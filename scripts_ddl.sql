/* SQL Server 2016 ou posterior. Execute na instância que contém bp_sustentar.
   Datas operacionais em UTC. Intervalos de cobertura são [início, fim).
   Este script cria a estrutura inicial e pode ser executado novamente.
   A aplicação deve higienizar os corpos antes de persistir. */
USE [bp_sustentar];
GO

SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRY
    IF DB_NAME() <> N'bp_sustentar'
        THROW 50001, N'Execute este script no banco bp_sustentar.', 1;

    BEGIN TRANSACTION;

    IF SCHEMA_ID(N'plataforma_pi') IS NULL
        EXEC(N'CREATE SCHEMA [plataforma_pi] AUTHORIZATION [dbo]');

    IF OBJECT_ID(N'plataforma_pi.fluxo', N'U') IS NULL
        CREATE TABLE plataforma_pi.fluxo (
            id tinyint NOT NULL CONSTRAINT PK_pi_fluxo PRIMARY KEY,
            codigo varchar(24) NOT NULL CONSTRAINT UQ_pi_fluxo_codigo UNIQUE
        );

    INSERT INTO plataforma_pi.fluxo (id, codigo)
    SELECT v.id, v.codigo
    FROM (VALUES (1, 'pagamento'), (2, 'principal'), (3, 'secundario')) AS v(id, codigo)
    WHERE NOT EXISTS (SELECT 1 FROM plataforma_pi.fluxo f WHERE f.id = v.id);

    IF OBJECT_ID(N'plataforma_pi.fonte_indice', N'U') IS NULL
        CREATE TABLE plataforma_pi.fonte_indice (
            id int IDENTITY NOT NULL CONSTRAINT PK_pi_fonte_indice PRIMARY KEY,
            cluster_id nvarchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
            indice nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
            CONSTRAINT UQ_pi_fonte_indice UNIQUE (cluster_id, indice)
        );

    IF OBJECT_ID(N'plataforma_pi.log_evento', N'U') IS NULL
    BEGIN
        CREATE TABLE plataforma_pi.log_evento (
            id bigint IDENTITY NOT NULL CONSTRAINT PK_pi_log_evento PRIMARY KEY,
            fonte_indice_id int NOT NULL REFERENCES plataforma_pi.fonte_indice(id),
            documento_id nvarchar(512) COLLATE Latin1_General_100_BIN2 NOT NULL,
            evento_em datetime2(3) NOT NULL,
            ingerido_em datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
            request_id nvarchar(256) COLLATE Latin1_General_100_BIN2 NULL,
            trace_id nvarchar(128) NULL,
            servico nvarchar(256) NULL,
            endpoint nvarchar(1024) NULL,
            metodo varchar(12) NULL,
            status_http smallint NULL CHECK (status_http BETWEEN 100 AND 599),
            nivel varchar(24) NULL,
            message_template nvarchar(1024) NULL,
            metadados_json nvarchar(max) NULL CHECK (ISJSON(metadados_json) = 1),
            CONSTRAINT UQ_pi_log_documento UNIQUE NONCLUSTERED (fonte_indice_id, documento_id)
        );
        CREATE INDEX IX_pi_log_fonte_data ON plataforma_pi.log_evento (fonte_indice_id, evento_em);
        CREATE INDEX IX_pi_log_request ON plataforma_pi.log_evento (request_id, evento_em) WHERE request_id IS NOT NULL;
    END;

    IF OBJECT_ID(N'plataforma_pi.log_payload', N'U') IS NULL
        CREATE TABLE plataforma_pi.log_payload (
            log_id bigint NOT NULL CONSTRAINT PK_pi_log_payload PRIMARY KEY
                REFERENCES plataforma_pi.log_evento(id),
            request_body nvarchar(max) NULL,
            response_body nvarchar(max) NULL,
            expira_em datetime2(3) NOT NULL
        );

    IF OBJECT_ID(N'plataforma_pi.operacao', N'U') IS NULL
    BEGIN
        CREATE TABLE plataforma_pi.operacao (
            id bigint IDENTITY NOT NULL CONSTRAINT PK_pi_operacao PRIMARY KEY,
            fluxo_id tinyint NOT NULL REFERENCES plataforma_pi.fluxo(id),
            tipo varchar(24) NOT NULL CHECK (tipo IN ('pagamento', 'credito', 'devolucao')),
            chave_correlacao nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
            end_to_end nvarchar(64) NULL,
            end_to_end_original nvarchar(64) NULL,
            forma_iniciacao varchar(48) NULL,
            resultado nvarchar(80) NOT NULL,
            valor_centavos bigint NULL CHECK (valor_centavos >= 0),
            ispb_origem char(8) NULL,
            ispb_destino char(8) NULL,
            instituicao_origem nvarchar(256) NULL,
            instituicao_destino nvarchar(256) NULL,
            iniciado_em datetime2(3) NULL,
            validado_em datetime2(3) NULL,
            notificado_em datetime2(3) NULL,
            liquidado_em datetime2(3) NULL,
            creditado_em datetime2(3) NULL,
            finalizado_em datetime2(3) NULL,
            atualizado_em datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
            CONSTRAINT UQ_pi_operacao UNIQUE (fluxo_id, tipo, chave_correlacao)
        );
        CREATE INDEX IX_pi_operacao_inicio ON plataforma_pi.operacao (fluxo_id, iniciado_em, id);
        CREATE INDEX IX_pi_operacao_credito ON plataforma_pi.operacao (fluxo_id, creditado_em, id) WHERE creditado_em IS NOT NULL;
        CREATE INDEX IX_pi_operacao_end_to_end ON plataforma_pi.operacao (end_to_end) WHERE end_to_end IS NOT NULL;
    END;

    IF OBJECT_ID(N'plataforma_pi.operacao_identificador', N'U') IS NULL
    BEGIN
        CREATE TABLE plataforma_pi.operacao_identificador (
            operacao_id bigint NOT NULL REFERENCES plataforma_pi.operacao(id),
            tipo varchar(48) NOT NULL,
            valor nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
            CONSTRAINT PK_pi_operacao_identificador PRIMARY KEY (operacao_id, tipo, valor)
        );
        CREATE INDEX IX_pi_identificador_busca ON plataforma_pi.operacao_identificador (tipo, valor, operacao_id);
    END;

    IF OBJECT_ID(N'plataforma_pi.etapa', N'U') IS NULL
        CREATE TABLE plataforma_pi.etapa (
            id bigint IDENTITY NOT NULL CONSTRAINT PK_pi_etapa PRIMARY KEY,
            operacao_id bigint NOT NULL REFERENCES plataforma_pi.operacao(id),
            chave_evidencia nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
            numero smallint NOT NULL CHECK (numero > 0),
            tentativa int NOT NULL CHECK (tentativa > 0),
            request_id nvarchar(256) NULL,
            servico nvarchar(256) NULL,
            endpoint nvarchar(1024) NULL,
            resultado nvarchar(256) NULL,
            correlacao nvarchar(256) NULL,
            iniciado_em datetime2(3) NOT NULL,
            finalizado_em datetime2(3) NULL,
            request_log_id bigint NULL REFERENCES plataforma_pi.log_evento(id),
            response_log_id bigint NULL REFERENCES plataforma_pi.log_evento(id),
            CONSTRAINT UQ_pi_etapa UNIQUE (operacao_id, chave_evidencia)
        );

    IF OBJECT_ID(N'plataforma_pi.etapa_log', N'U') IS NULL
        CREATE TABLE plataforma_pi.etapa_log (
            etapa_id bigint NOT NULL REFERENCES plataforma_pi.etapa(id),
            log_id bigint NOT NULL REFERENCES plataforma_pi.log_evento(id),
            CONSTRAINT PK_pi_etapa_log PRIMARY KEY (etapa_id, log_id)
        );

    IF OBJECT_ID(N'plataforma_pi.chamada_http', N'U') IS NULL
    BEGIN
        CREATE TABLE plataforma_pi.chamada_http (
            id bigint IDENTITY NOT NULL CONSTRAINT PK_pi_chamada_http PRIMARY KEY,
            log_id bigint NOT NULL REFERENCES plataforma_pi.log_evento(id),
            direcao varchar(8) NOT NULL CHECK (direcao IN ('entrada', 'saida')),
            metodo varchar(12) NULL,
            destino nvarchar(1024) NULL,
            iniciado_em datetime2(3) NULL,
            observado_em datetime2(3) NOT NULL,
            status_http smallint NULL CHECK (status_http BETWEEN 100 AND 599),
            duracao_ms decimal(19,3) NULL CHECK (duracao_ms >= 0),
            timeout_explicito bit NOT NULL DEFAULT 0,
            CONSTRAINT UQ_pi_chamada_http UNIQUE (log_id, direcao)
        );
        CREATE INDEX IX_pi_chamada_http_data ON plataforma_pi.chamada_http (observado_em);
    END;

    IF OBJECT_ID(N'plataforma_pi.etapa_chamada', N'U') IS NULL
        CREATE TABLE plataforma_pi.etapa_chamada (
            etapa_id bigint NOT NULL REFERENCES plataforma_pi.etapa(id),
            chamada_id bigint NOT NULL REFERENCES plataforma_pi.chamada_http(id),
            CONSTRAINT PK_pi_etapa_chamada PRIMARY KEY (etapa_id, chamada_id)
        );

    IF OBJECT_ID(N'plataforma_pi.lote', N'U') IS NULL
        CREATE TABLE plataforma_pi.lote (
            id bigint IDENTITY NOT NULL CONSTRAINT PK_pi_lote PRIMARY KEY,
            log_entrada_id bigint NOT NULL REFERENCES plataforma_pi.log_evento(id),
            recebido_em datetime2(3) NOT NULL,
            quantidade_informada int NULL CHECK (quantidade_informada >= 0),
            CONSTRAINT UQ_pi_lote_entrada UNIQUE (log_entrada_id)
        );

    IF OBJECT_ID(N'plataforma_pi.lote_item', N'U') IS NULL
        CREATE TABLE plataforma_pi.lote_item (
            lote_id bigint NOT NULL REFERENCES plataforma_pi.lote(id),
            operacao_id bigint NOT NULL REFERENCES plataforma_pi.operacao(id),
            CONSTRAINT PK_pi_lote_item PRIMARY KEY (lote_id, operacao_id)
        );

    IF OBJECT_ID(N'plataforma_pi.ingestao_controle', N'U') IS NULL
        CREATE TABLE plataforma_pi.ingestao_controle (
            fluxo_id tinyint NOT NULL CONSTRAINT PK_pi_ingestao_controle PRIMARY KEY
                REFERENCES plataforma_pi.fluxo(id),
            habilitado bit NOT NULL DEFAULT 0,
            intervalo_consulta_segundos int NOT NULL DEFAULT 120 CHECK (intervalo_consulta_segundos > 0),
            janela_consulta_minutos int NOT NULL DEFAULT 15 CHECK (janela_consulta_minutos > 0),
            historico_desde datetime2(3) NULL,
            proxima_consulta_em datetime2(3) NULL,
            titular_lease uniqueidentifier NULL,
            lease_expira_em datetime2(3) NULL,
            ultimo_sucesso_em datetime2(3) NULL,
            atualizado_em datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME()
        );

    INSERT INTO plataforma_pi.ingestao_controle (fluxo_id)
    SELECT f.id FROM plataforma_pi.fluxo f
    WHERE NOT EXISTS (SELECT 1 FROM plataforma_pi.ingestao_controle c WHERE c.fluxo_id = f.id);

    IF OBJECT_ID(N'plataforma_pi.cobertura', N'U') IS NULL
    BEGIN
        CREATE TABLE plataforma_pi.cobertura (
            id bigint IDENTITY NOT NULL CONSTRAINT PK_pi_cobertura PRIMARY KEY,
            fluxo_id tinyint NOT NULL REFERENCES plataforma_pi.fluxo(id),
            fonte varchar(80) NOT NULL,
            inicio datetime2(3) NOT NULL,
            fim datetime2(3) NOT NULL,
            estado_coleta varchar(12) NOT NULL DEFAULT 'pendente'
                CHECK (estado_coleta IN ('pendente', 'parcial', 'completa', 'falha')),
            estado_correlacao varchar(12) NOT NULL DEFAULT 'pendente'
                CHECK (estado_correlacao IN ('pendente', 'parcial', 'completa', 'falha')),
            documentos_lidos bigint NULL CHECK (documentos_lidos >= 0),
            atualizado_em datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
            CONSTRAINT CK_pi_cobertura_intervalo CHECK (inicio < fim),
            CONSTRAINT CK_pi_cobertura_pronta CHECK (estado_correlacao <> 'completa' OR estado_coleta = 'completa'),
            CONSTRAINT UQ_pi_cobertura UNIQUE (fluxo_id, fonte, inicio, fim)
        );
        CREATE INDEX IX_pi_cobertura_consulta ON plataforma_pi.cobertura (fluxo_id, inicio, fim)
            INCLUDE (fonte, estado_coleta, estado_correlacao);
    END;

    IF OBJECT_ID(N'plataforma_pi.ingestao_execucao', N'U') IS NULL
        CREATE TABLE plataforma_pi.ingestao_execucao (
            id bigint IDENTITY NOT NULL CONSTRAINT PK_pi_ingestao_execucao PRIMARY KEY,
            cobertura_id bigint NOT NULL REFERENCES plataforma_pi.cobertura(id),
            modo varchar(12) NOT NULL CHECK (modo IN ('continua', 'historica')),
            estado varchar(12) NOT NULL CHECK (estado IN ('executando', 'concluida', 'parcial', 'falha', 'interrompida')),
            iniciado_em datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
            encerrado_em datetime2(3) NULL,
            documentos_lidos bigint NULL CHECK (documentos_lidos >= 0),
            documentos_novos bigint NULL CHECK (documentos_novos >= 0),
            erro nvarchar(2000) NULL
        );

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
GO
