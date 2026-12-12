/* FlightDeck structured routing engine. Training/planning only. */
const FlightDeckRouting=(()=>{
  "use strict";
  const up=x=>String(x??"").trim().toUpperCase();
  const fail=m=>{throw new Error(m)};
  const finite=x=>typeof x==="number"&&Number.isFinite(x);
  const coord=p=>p&&finite(p.lat)&&finite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
  const rad=x=>x*Math.PI/180;
  function nm(a,b){
    const h=Math.sin(rad(b.lat-a.lat)/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(rad(b.lon-a.lon)/2)**2;
    return 3440.065*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
  }
  function polyNm(g){return g.slice(1).reduce((sum,p,i)=>sum+nm(g[i],p),0)}
  function fl(v){return Number.isInteger(v)&&v>=0&&v<=600}
  function compile(raw){
    if(!raw||raw.schema!=="flightdeck-navdata/1")fail("Formato navdata non supportato");
    if(!/^\d{4}$/.test(String(raw.airac))||!String(raw.source||"").trim())fail("Indicare AIRAC e fonte");
    if(!Array.isArray(raw.points)||!Array.isArray(raw.airways)||!Array.isArray(raw.procedures))fail("Mancano points, airways o procedures");
    const points=new Map(),edges=new Map(),procedures=new Map(),segments=[];
    for(const p of raw.points){
      const id=String(p.id||"").trim(),ident=up(p.ident);
      if(!id||!ident||points.has(id)||!coord(p))fail("Waypoint duplicato o coordinate non valide: "+id);
      points.set(id,{id,ident,lat:p.lat,lon:p.lon,airport:up(p.airport),kind:up(p.kind)||"FIX"});
      edges.set(id,[]);
    }
    const get=id=>points.get(String(id));
    for(const s of raw.airways){
      const a=get(s.from),b=get(s.to),airway=up(s.airway),dir=up(s.direction),availability=up(s.availability),parity=up(s.parity||"ANY");
      if(!a||!b||a.id===b.id||!airway||!/^[A-Z0-9]{2,8}$/.test(airway))fail("Segmento ATS con riferimenti non validi");
      if(!["F","B","N"].includes(dir))fail("Direzione ATS non esplicita: "+airway);
      if(!fl(s.minFL)||!fl(s.maxFL)||s.minFL>s.maxFL)fail("Limiti FL non validi: "+airway);
      if(!["OPEN","CLOSED","CONDITIONAL"].includes(availability))fail("Disponibilità non esplicita: "+airway);
      if(!["ANY","ODD","EVEN"].includes(parity))fail("Parità FL non valida");
      if(dir==="N"&&parity!=="ANY")fail("Codificare separatamente i due sensi con parità diversa");
      if(s.allowedFL!=null&&(!Array.isArray(s.allowedFL)||!s.allowedFL.every(fl)))fail("allowedFL non valido");
      if(s.meaFL!=null&&!fl(s.meaFL))fail("MEA non valido");
      const d=nm(a,b);if(!(d>0))fail("Segmento ATS di lunghezza nulla");
      const seg={from:a.id,to:b.id,airway,d,direction:dir,availability,minFL:s.minFL,maxFL:s.maxFL,meaFL:s.meaFL??null,parity,allowedFL:s.allowedFL||null};
      segments.push(seg);
      if(availability!=="OPEN")continue;
      if(dir==="F"||dir==="N")edges.get(a.id).push({...seg,from:a.id,to:b.id});
      if(dir==="B"||dir==="N")edges.get(b.id).push({...seg,from:b.id,to:a.id});
    }
    for(const p of raw.procedures){
      const id=String(p.id||"").trim(),kind=up(p.kind),airport=up(p.airport),name=up(p.name),runway=up(p.runway),start=get(p.start);
      if(!id||procedures.has(id)||!["SID","STAR"].includes(kind)||!/^[A-Z]{4}$/.test(airport)||!name||!/^(0[1-9]|[12][0-9]|3[0-6])[LRC]?$/.test(runway)||!start||!Array.isArray(p.legs))fail("Procedura non valida: "+id);
      let prev=start,problem="",legs=[];
      for(const row of p.legs){
        const dest=get(row.to),type=up(row.type);
        if(!dest||!type)fail("Leg priva di fix o tipo: "+id);
        let geometry=row.geometry;
        if(geometry==null&&["TF","DF"].includes(type))geometry=[prev,dest];
        if(!Array.isArray(geometry)||geometry.length<2||!geometry.every(coord)){
          problem="Leg "+type+" verso "+dest.ident+" priva di geometria pubblicata";
          break;
        }
        if(nm(geometry[0],prev)>.1||nm(geometry[geometry.length-1],dest)>.1){
          problem="Geometria non raccordata ai fix: "+dest.ident;break;
        }
        geometry=geometry.map(q=>({lat:q.lat,lon:q.lon}));
        geometry[0]={lat:prev.lat,lon:prev.lon};geometry[geometry.length-1]={lat:dest.lat,lon:dest.lon};
        const d=polyNm(geometry);
        if(!(d>0)){problem="Leg a distanza nulla: "+dest.ident;break}
        if(row.distanceNm!=null&&(!finite(row.distanceNm)||row.distanceNm<=0)){problem="Distanza non valida";break}
        if(row.distanceNm!=null&&Math.abs(row.distanceNm-d)>Math.max(.5,d*.1)){problem="Distanza e geometria non coerenti: "+dest.ident;break}
        legs.push({from:prev.id,to:dest.id,type,geometry,distanceNm:row.distanceNm??d,courseTrue:finite(row.courseTrue)&&row.courseTrue>=0&&row.courseTrue<360?row.courseTrue:null});
        prev=dest;
      }
      procedures.set(id,{id,kind,airport,name,runway,transition:up(p.transition),start:start.id,end:prev.id,legs,problem});
    }
    if(!segments.length)fail("Nessun segmento ATS nel database");
    return {airac:String(raw.airac),source:String(raw.source),validFrom:raw.validFrom||null,validTo:raw.validTo||null,points,edges,procedures,segments};
  }
  function usable(e,level){
    if(!fl(level)||level<e.minFL||level>e.maxFL)return false;
    if(e.allowedFL&&!e.allowedFL.includes(level))return false;
    if(e.parity!=="ANY"&&(level%10!==0||((level/10)%2===1)!==(e.parity==="ODD")))return false;
    return true;
  }
  function search(db,start,end,level){
    if(!db.points.has(start)||!db.points.has(end)||!fl(level))return null;
    if(start===end)return {nodes:[start],edges:[],distanceNm:0};
    const key=(id,awy)=>JSON.stringify([id,awy]);
    const first=key(start,""),q=[{id:start,awy:"",key:first,cost:0}],best=new Map([[first,0]]),prev=new Map();
    let goal=null;
    while(q.length){
      q.sort((a,b)=>a.cost-b.cost);
      const u=q.shift();if(u.cost!==best.get(u.key))continue;
      if(u.id===end){goal=u;break}
      for(const e of db.edges.get(u.id)||[]){
        if(!usable(e,level))continue;
        const k=key(e.to,e.airway),cost=u.cost+e.d+(u.awy&&u.awy!==e.airway?2:0);
        if(cost>=(best.get(k)??Infinity))continue;
        best.set(k,cost);prev.set(k,{key:u.key,edge:e});q.push({id:e.to,awy:e.airway,key:k,cost});
      }
    }
    if(!goal)return null;
    const es=[];let k=goal.key;
    while(k!==first){const p=prev.get(k);if(!p)return null;es.unshift(p.edge);k=p.key}
    return {nodes:[start,...es.map(e=>e.to)],edges:es,distanceNm:es.reduce((s,e)=>s+e.d,0)};
  }
  function route(db,spec){
    if(!db)fail("Importare navdata strutturati");
    if(!fl(spec.level))fail("Selezionare un FL di crociera");
    const sid=db.procedures.get(spec.sid),star=db.procedures.get(spec.star);
    if(!sid||sid.kind!=="SID"||sid.airport!==up(spec.dep)||sid.runway!==up(spec.depRwy))fail("SID non presente per aeroporto e pista selezionati");
    if(!star||star.kind!=="STAR"||star.airport!==up(spec.dest)||star.runway!==up(spec.arrRwy))fail("STAR non presente per aeroporto e pista selezionati");
    if(sid.problem)fail(sid.name+": "+sid.problem);
    if(star.problem)fail(star.name+": "+star.problem);
    const r=search(db,sid.end,star.start,spec.level);
    if(!r)fail("Nessun percorso ATS pubblicato nella direzione e al FL richiesti: "+db.points.get(sid.end).ident+" → "+db.points.get(star.start).ident);
    const legs=[
      ...sid.legs.map(l=>({...l,phase:"SID",via:sid.name})),
      ...r.edges.map(e=>({from:e.from,to:e.to,type:"ATS",phase:"ENR",via:e.airway,geometry:[db.points.get(e.from),db.points.get(e.to)].map(q=>({lat:q.lat,lon:q.lon})),distanceNm:e.d,minFL:e.meaFL,lowerFL:e.minFL,upperFL:e.maxFL,flightLevel:spec.level})),
      ...star.legs.map(l=>({...l,phase:"STAR",via:star.name}))
    ];
    let current=sid.start;for(const l of legs){if(l.from!==current)fail("Discontinuità di procedura");current=l.to}
    if(current!==star.end||!legs.length)fail("Percorso incompleto");
    return {start:sid.start,end:star.end,legs,sidJoin:sid.end,starJoin:star.start,sid,star,distanceNm:legs.reduce((s,l)=>s+l.distanceNm,0)};
  }
  return {compile,search,route,nm,polyNm};
})();
if(typeof module==="object"&&module.exports)module.exports=FlightDeckRouting;
