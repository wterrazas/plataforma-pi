import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverageMetrics, createArchive, uncovered } from './pix-archive.mjs';
import { compileFilters, hybridFetch } from './pix-archive-read.mjs';

const start=Date.parse('2026-12-18T12:00:00Z');
const end=start+900_000;
const iso=ms=>new Date(ms).toISOString();

test('a cobertura combina janelas sobrepostas e mantém lacunas reais',()=>{
  assert.deepEqual(uncovered(0,100,[{start:70,end:90},{start:0,end:20},{start:15,end:50}]),
    [{start:50,end:70},{start:90,end:100}]);
});

test('indicadores contam a interseção das fontes e separam o histórico das últimas 24 horas',()=>{
  const day=86_400_000;
  const since=start-2*day;
  const recent=start-day;
  const measure=coverageMetrics('principal',iso(since),start,[
    {fonte:'pix-validacao-api*',inicio:iso(since),fim:iso(start)},
    {fonte:'pix-registra*',inicio:iso(since+day/2),fim:iso(recent+day/4)},
    {fonte:'pix-registra*',inicio:iso(recent),fim:iso(recent+day/2)},
  ]);
  assert.deepEqual(measure,{
    history:{totalMs:day,coveredMs:day/2},
    recent:{totalMs:day,coveredMs:day/2},
  });
});

test('o coletor grava janela de 15 minutos e preserva a contagem de novos em um reprocessamento',async ()=>{
  const reads=[];
  const completed=[];
  const written=new Set();
  const store={
    controls:async()=>[{codigo:'principal',habilitado:true,janela_consulta_minutos:15,intervalo_consulta_segundos:120}],
    claim:async()=>true,enabled:async()=>true,begin:async()=>1,release:async()=>{},
    write:async(_flow,_token,[hit])=>{
      assert.match(hit.body.root,/\[Oculto\]/);
      assert.equal(hit.source.Body,undefined);
      const key=hit.index+'/'+hit.id;
      const exists=written.has(key);
      written.add(key);
      return exists?0:1;
    },
    finish:async(_flow,_token,_run,state,read,inserted)=>completed.push([state,read,inserted]),
  };
  const archive=createArchive({store,now:()=>end,env:{PIX_ELASTIC_URL:'http://local.invalid',PIX_ELASTIC_AUTH:'test'},
    fetcher:async(url,options)=>{
      reads.push(JSON.parse(options.body).query.range['@timestamp']);
      return Response.json({hits:{hits:[{_id:'1',_index:new URL(url).pathname.split('/')[1].slice(0,-1),_source:{
        '@timestamp':iso(start),RequestPath:'/v1/autenticar',Body:'{"chave":"teste"}',
      }}]}});
    }});
  await archive.tick();
  await archive.tick();
  assert.deepEqual(reads,Array(4).fill({gte:iso(start),lt:iso(end)}));
  assert.deepEqual(completed,[['concluida',1,1],['concluida',1,1],['concluida',1,0],['concluida',1,0]]);
});

test('a consulta híbrida restringe a ida ao Elastic à lacuna da janela',async ()=>{
  const midpoint=start+300_000;
  const ranges=[];
  const store={coverage:async()=>[{start,end:midpoint}],query:async(statement,params)=>{
    assert.match(statement,/l.request_id/);
    assert.equal(params.end,iso(midpoint));
    return [{doc:'sql',indice:'pix-registra',meta:JSON.stringify({'@timestamp':iso(start),RequestId:'id1'})}];
  }};
  const fetcher=async(_url,options)=>{
    ranges.push(JSON.parse(options.body).query.bool.filter[0].range['@timestamp']);
    return Response.json({hits:{hits:[{_id:'elastic',_index:'pix-registra',_source:{RequestId:'id1'}}]}});
  };
  const request=hybridFetch(store,'principal',{},fetcher);
  const initial=await request('http://local.invalid/pix-registra*/_search?scroll=1m',{method:'POST',
    body:JSON.stringify({size:2,query:{bool:{filter:[
      {range:{'@timestamp':{gte:iso(start),lt:iso(end)}}},{term:{'RequestId.keyword':'id1'}},
    ]}}})}).then(r=>r.json());
  assert.deepEqual(ranges,[{gte:iso(midpoint),lt:iso(end)}]);
  assert.deepEqual(initial.hits.hits.map(hit=>hit._id),['sql','elastic']);
});

test('os filtros SQL parametrizam valores e rejeitam campos com sintaxe não permitida',()=>{
  const params={};
  const sql=compileFilters({terms:{'RequestId.keyword':["x' ; DROP TABLE"]}},params);
  assert.doesNotMatch(sql,/DROP/);
  assert.match(params.v0,/DROP/);
  assert.throws(()=>compileFilters({term:{"x'--":1}},{}),/não suportado/);
});
