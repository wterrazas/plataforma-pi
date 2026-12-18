const schema = 'plataforma_pi.';
const control = schema+'ingestao_controle';
const flow = '(SELECT id FROM plataforma_pi.fluxo WHERE codigo=@flow)';

export function sqlArchive(env) {
  if (!env.PIX_SQL_SERVER) return null;
  let connection;
  async function query(statement,params={}) {
    connection ??= import('mssql').then(async ({default:sql})=>{
      const pool = new sql.ConnectionPool({
        server:env.PIX_SQL_SERVER,port:Number(env.PIX_SQL_PORT || 1433),
        database:env.PIX_SQL_DATABASE || 'bp_sustentar',user:env.PIX_SQL_USER,password:env.PIX_SQL_PASSWORD,
        requestTimeout:60_000,pool:{max:4,min:0,idleTimeoutMillis:30_000},
        options:{encrypt:true,trustServerCertificate:env.PIX_SQL_TRUST_CERTIFICATE==='1'},
      });
      pool.on('error',()=>{});
      return {pool:await pool.connect(),sql};
    }).catch(error=>{connection=undefined;throw error;});
    const {pool,sql}=await connection;
    const request=pool.request();
    for (const [key,value] of Object.entries(params)) request.input(key,sql.NVarChar(sql.MAX),value);
    return (await request.query(statement)).recordset ?? [];
  }
  const leaseGuard = `IF NOT EXISTS(SELECT 1 FROM ${control} WITH (UPDLOCK,HOLDLOCK)
    WHERE fluxo_id=${flow} AND titular_lease=CONVERT(uniqueidentifier,@token)
    AND lease_expira_em>SYSUTCDATETIME()) THROW 50002,'Lease expirado.',1;`;
  const transaction = body => `SET XACT_ABORT ON; BEGIN TRANSACTION; ${leaseGuard} ${body} COMMIT;`;
  return {
    query,
    controls:()=>query(`SELECT f.codigo,c.* FROM ${control} c JOIN plataforma_pi.fluxo f ON f.id=c.fluxo_id ORDER BY f.id`),
    recent:()=>query(`SELECT TOP (30) f.codigo,c.inicio,c.fim,c.fonte,e.modo,
      CASE WHEN e.estado='executando' AND (i.lease_expira_em IS NULL OR i.lease_expira_em<=SYSUTCDATETIME())
        THEN 'interrompida' ELSE e.estado END AS estado,e.documentos_lidos,e.documentos_novos
      FROM plataforma_pi.ingestao_execucao e JOIN plataforma_pi.cobertura c ON c.id=e.cobertura_id
      JOIN plataforma_pi.fluxo f ON f.id=c.fluxo_id JOIN ${control} i ON i.fluxo_id=f.id ORDER BY e.id DESC`),
    coverageSpans:()=>query(`WITH ordered AS (
        SELECT c.fluxo_id,c.fonte,c.inicio,c.fim,c.id,
          MAX(c.fim) OVER(PARTITION BY c.fluxo_id,c.fonte ORDER BY c.inicio,c.id
            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_end
        FROM plataforma_pi.cobertura c JOIN ${control} i ON i.fluxo_id=c.fluxo_id
        WHERE c.estado_coleta='completa' AND c.fim>COALESCE(i.historico_desde,DATEADD(day,-1,SYSUTCDATETIME()))
      ), grouped AS (
        SELECT *,SUM(CASE WHEN previous_end>=inicio THEN 0 ELSE 1 END)
          OVER(PARTITION BY fluxo_id,fonte ORDER BY inicio,id ROWS UNBOUNDED PRECEDING) AS island
        FROM ordered
      )
      SELECT f.codigo,g.fonte,MIN(g.inicio) AS inicio,MAX(g.fim) AS fim
      FROM grouped g JOIN plataforma_pi.fluxo f ON f.id=g.fluxo_id
      GROUP BY f.codigo,g.fonte,g.island`),
    toggle:(codigo,enabled,from)=>query(`UPDATE ${control} SET habilitado=CONVERT(bit,@enabled),
      historico_desde=COALESCE(CONVERT(datetime2(3),@from,127),historico_desde,
        CASE WHEN @enabled='1' THEN DATEADD(minute,-janela_consulta_minutos,SYSUTCDATETIME()) END),
      proxima_consulta_em=SYSUTCDATETIME(),atualizado_em=SYSUTCDATETIME() WHERE fluxo_id=${flow}`,
    {flow:codigo,enabled:enabled?'1':'0',from}),
    async claim(codigo,token) {
      const rows=await query(`UPDATE ${control} SET titular_lease=CONVERT(uniqueidentifier,@token),
        lease_expira_em=DATEADD(minute,5,SYSUTCDATETIME()) OUTPUT inserted.fluxo_id
        WHERE fluxo_id=${flow} AND habilitado=1 AND (proxima_consulta_em IS NULL OR proxima_consulta_em<=SYSUTCDATETIME())
        AND (lease_expira_em IS NULL OR lease_expira_em<=SYSUTCDATETIME())`,{flow:codigo,token});
      return rows.length>0;
    },
    async enabled(codigo,token) {
      return (await query(`SELECT 1 AS enabled FROM ${control} WHERE fluxo_id=${flow} AND habilitado=1
        AND titular_lease=CONVERT(uniqueidentifier,@token) AND lease_expira_em>SYSUTCDATETIME()`,{flow:codigo,token})).length>0;
    },
    release:(codigo,token,next)=>query(`UPDATE ${control} SET titular_lease=NULL,lease_expira_em=NULL,
      proxima_consulta_em=CONVERT(datetime2(3),@next,127) WHERE fluxo_id=${flow} AND titular_lease=CONVERT(uniqueidentifier,@token)`,
    {flow:codigo,token,next}),
    async coverage(codigo,source,start,end) {
      const rows=await query(`SELECT inicio,fim FROM plataforma_pi.cobertura WHERE fluxo_id=${flow}
        AND fonte=@source AND estado_coleta='completa' AND inicio<CONVERT(datetime2(3),@end,127)
        AND fim>CONVERT(datetime2(3),@start,127)`,{flow:codigo,source,start,end});
      return rows.map(row=>({start:+row.inicio,end:+row.fim}));
    },
    async begin(codigo,source,start,end,mode,token) {
      const [run]=await query(transaction(`
        DECLARE @id bigint;
        SELECT @id=id FROM plataforma_pi.cobertura WHERE fluxo_id=${flow} AND fonte=@source
          AND inicio=CONVERT(datetime2(3),@start,127) AND fim=CONVERT(datetime2(3),@end,127);
        IF @id IS NULL BEGIN
          INSERT INTO plataforma_pi.cobertura(fluxo_id,fonte,inicio,fim)
          VALUES(${flow},@source,CONVERT(datetime2(3),@start,127),CONVERT(datetime2(3),@end,127));
          SET @id=SCOPE_IDENTITY();
        END;
        UPDATE e SET estado='interrompida',encerrado_em=SYSUTCDATETIME()
          FROM plataforma_pi.ingestao_execucao e JOIN plataforma_pi.cobertura c ON c.id=e.cobertura_id
          WHERE c.fluxo_id=${flow} AND e.estado='executando';
        INSERT INTO plataforma_pi.ingestao_execucao(cobertura_id,modo,estado)
          OUTPUT inserted.id VALUES(@id,@mode,'executando');
      `),{flow:codigo,source,start,end,mode,token});
      return String(run.id);
    },
    async write(codigo,token,hits,run) {
      const [row]=await query(transaction(`
        DECLARE @batch TABLE(indice nvarchar(255) COLLATE Latin1_General_100_BIN2,
          doc nvarchar(512) COLLATE Latin1_General_100_BIN2, at datetime2(3), meta nvarchar(max), body nvarchar(max),
          UNIQUE NONCLUSTERED(indice,doc));
        INSERT INTO @batch SELECT indice,doc,CONVERT(datetime2(3),at,127),meta,body
        FROM OPENJSON(@hits) WITH (indice nvarchar(255) '$.index',doc nvarchar(512) '$.id',at nvarchar(40),
          meta nvarchar(max) '$.source' AS JSON,body nvarchar(max) AS JSON);
        INSERT INTO plataforma_pi.fonte_indice(cluster_id,indice)
        SELECT DISTINCT @cluster,b.indice FROM @batch b WHERE NOT EXISTS (
          SELECT 1 FROM plataforma_pi.fonte_indice f WITH (UPDLOCK,HOLDLOCK) WHERE f.cluster_id=@cluster AND f.indice=b.indice);
        DECLARE @new TABLE(id bigint, fonte int, doc nvarchar(512) COLLATE Latin1_General_100_BIN2);
        INSERT INTO plataforma_pi.log_evento(fonte_indice_id,documento_id,evento_em,request_id,trace_id,servico,endpoint,metodo,
          status_http,nivel,message_template,metadados_json)
        OUTPUT inserted.id,inserted.fonte_indice_id,inserted.documento_id INTO @new
        SELECT f.id,b.doc,b.at,LEFT(JSON_VALUE(b.meta,'$.RequestId'),256),LEFT(JSON_VALUE(b.meta,'$.TraceId'),128),
          LEFT(JSON_VALUE(b.meta,'$.SourceContext'),256),LEFT(JSON_VALUE(b.meta,'$.RequestPath'),1024),
          LEFT(JSON_VALUE(b.meta,'$.Method'),12),CASE WHEN s.code BETWEEN 100 AND 599 THEN s.code END,
          LEFT(JSON_VALUE(b.meta,'$.level'),24),LEFT(JSON_VALUE(b.meta,'$.messageTemplate'),1024),b.meta
        FROM @batch b JOIN plataforma_pi.fonte_indice f ON f.cluster_id=@cluster AND f.indice=b.indice
        CROSS APPLY (SELECT TRY_CONVERT(smallint,JSON_VALUE(b.meta,'$.StatusCode')) AS code) s
        WHERE NOT EXISTS(SELECT 1 FROM plataforma_pi.log_evento l WITH (UPDLOCK,HOLDLOCK)
          WHERE l.fonte_indice_id=f.id AND l.documento_id=b.doc);
        INSERT INTO plataforma_pi.log_payload(log_id,request_body,expira_em)
        SELECT n.id,b.body,DATEADD(day,CONVERT(int,@retention),SYSUTCDATETIME()) FROM @new n
        JOIN plataforma_pi.fonte_indice f ON f.id=n.fonte JOIN @batch b ON b.indice=f.indice AND b.doc=n.doc
        WHERE b.body<>N'{}';
        UPDATE ${control} SET lease_expira_em=DATEADD(minute,5,SYSUTCDATETIME()) WHERE fluxo_id=${flow};
        DECLARE @inserted int=(SELECT COUNT(*) FROM @new);
        UPDATE plataforma_pi.ingestao_execucao
          SET documentos_lidos=COALESCE(documentos_lidos,0)+(SELECT COUNT(*) FROM @batch),
              documentos_novos=COALESCE(documentos_novos,0)+@inserted
          WHERE id=CONVERT(bigint,@run) AND estado='executando';
        SELECT @inserted AS inserted;
      `),{flow:codigo,token,run:String(run),hits:JSON.stringify(hits),cluster:env.PIX_ELASTIC_CLUSTER_ID || 'pix-elasticsearch',retention:env.PIX_PAYLOAD_RETENTION_DAYS || '90'});
      return row.inserted;
    },
    finish:(codigo,token,run,state,read,inserted,error)=>query(transaction(`
      UPDATE plataforma_pi.ingestao_execucao SET estado=@state,encerrado_em=SYSUTCDATETIME(),
        documentos_lidos=CONVERT(bigint,@read),documentos_novos=CONVERT(bigint,@inserted),erro=@error WHERE id=CONVERT(bigint,@run);
      UPDATE c SET estado_coleta=CASE WHEN @state='concluida' THEN 'completa'
        WHEN c.estado_coleta='completa' THEN 'completa' ELSE @state END,
        documentos_lidos=CONVERT(bigint,@read),atualizado_em=SYSUTCDATETIME()
        FROM plataforma_pi.cobertura c JOIN plataforma_pi.ingestao_execucao e ON e.cobertura_id=c.id WHERE e.id=CONVERT(bigint,@run);
      IF @state='concluida' UPDATE ${control} SET ultimo_sucesso_em=SYSUTCDATETIME() WHERE fluxo_id=${flow};
    `),{flow:codigo,token,run,state,read:String(read),inserted:String(inserted),error}),
  };
}
