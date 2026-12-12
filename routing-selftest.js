/* Synthetic fixtures only, never actual flight data. Run: node routing-selftest.js */
function testRouting(E){
  const assert=(ok,m)=>{if(!ok)throw new Error("TEST FAILED: "+m)};
  const p=(id,lat,lon,airport="")=>({id,ident:id,lat,lon,airport,kind:"FIX"});
  const seg=(from,to,airway,direction="F",minFL=60,maxFL=150,availability="OPEN",parity="ANY")=>({from,to,airway,direction,minFL,maxFL,availability,parity});
  const raw={schema:"flightdeck-navdata/1",airac:"0001",source:"SYNTHETIC TEST ONLY",points:[
    p("R1",44,10,"ZZZZ"),p("LOCAL1",44.05,10.05),p("A",44.1,10.1),p("B",44.2,10.2),p("C",44.3,10.3),p("D",44.2,10.5),p("R2",44.4,10.4,"YYYY"),p("NEAR",44.15,10.15)
  ],airways:[
    seg("A","B","T01"),seg("B","C","T01"),
    seg("C","D","T02","B"),seg("A","D","T02","F",180,250),
    seg("A","C","T03","F",60,150,"CLOSED"),
    seg("D","B","T04","N",60,150),
    seg("A","NEAR","T05","F",60,150,"CONDITIONAL")
  ],procedures:[
    {id:"SID1",airport:"ZZZZ",kind:"SID",name:"TEST1A",runway:"30",start:"R1",legs:[{to:"LOCAL1",type:"TF"},{to:"A",type:"TF"}]},
    {id:"STAR1",airport:"YYYY",kind:"STAR",name:"TEST1B",runway:"12",start:"C",legs:[{to:"R2",type:"RF",geometry:[{lat:44.3,lon:10.3},{lat:44.32,lon:10.38},{lat:44.4,lon:10.4}]}]},
    {id:"BAD",airport:"YYYY",kind:"STAR",name:"BAD1B",runway:"12",start:"C",legs:[{to:"R2",type:"RF"}]}
  ]};
  const d=E.compile(raw),s=E.search(d,"A","C",100);
  assert(s.nodes.join(",")==="A,B,C","only consecutive published segments");
  assert(E.search(d,"C","A",100)===null,"one-way restriction");
  assert(E.search(d,"A","C",170)===null,"altitude constraint");
  assert(E.search(d,"A","NEAR",100)===null,"conditional segment not assumed open");
  assert(E.search(d,"D","C",100).edges[0].airway==="T02","backward-only segment");
  assert(E.search(d,"C","D",100)===null,"backward-only segment not reversed");
  const spec={dep:"ZZZZ",dest:"YYYY",depRwy:"30",arrRwy:"12",sid:"SID1",star:"STAR1",level:100};
  const r=E.route(d,spec);
  assert([r.start,...r.legs.map(x=>x.to)].join(",")==="R1,LOCAL1,A,B,C,R2","same complete ordered path for map and navlog");
  assert(r.legs.at(-1).geometry.length===3&&r.legs.at(-1).type==="RF","published arc geometry preserved");
  assert(r.legs.at(-1).distanceNm>E.nm(d.points.get("C"),d.points.get("R2")),"arc not replaced with chord");
  let rejected=false;try{E.route(d,{...spec,star:"BAD"})}catch(e){rejected=true}assert(rejected,"missing arc not invented");
  rejected=false;try{E.route(d,{...spec,depRwy:"12"})}catch(e){rejected=true}assert(rejected,"runway must match");
  rejected=false;try{E.compile({...raw,airways:[{...raw.airways[0],direction:""}]})}catch(e){rejected=true}assert(rejected,"unknown direction not treated as bidirectional");
  return "11 checks passed";
}
if(typeof module==="object"&&require.main===module)console.log(testRouting(require("./routing-engine.js")));
