/* Structured routing UI: no topology inferred from chart labels. */
(function(){
  "use strict";
  const engine=FlightDeckRouting;
  let database=null,dbTask=null,rawData=null,loadError="",dbStamp="";
  const up=x=>String(x??"").trim().toUpperCase();
  const $n=id=>document.getElementById(id);
  const msg=s=>{const el=$n("routingDataStatus");if(el)el.textContent=s};
  const sourceNotice=()=>database?"NAVDATA "+database.airac+" · "+database.segments.length+" segmenti · "+database.procedures.size+" procedure · non validato IFPS":"NAVDATA non caricato: calcolo automatico disabilitato. Le rotte precedenti non sono verificate.";
  function store(action,value){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open("FlightDeckRoutingV1",1);
      req.onupgradeneeded=()=>req.result.createObjectStore("data");
      req.onerror=()=>reject(req.error||Error("Archivio navdata non disponibile"));
      req.onsuccess=()=>{
        const d=req.result,tx=d.transaction("data",action==="put"?"readwrite":"readonly"),st=tx.objectStore("data");
        const r=action==="put"?st.put(value,"navdata"):st.get("navdata");
        let result; r.onsuccess=()=>{result=r.result};
        tx.oncomplete=()=>{d.close();resolve(result)};
        tx.onabort=tx.onerror=()=>{d.close();reject(tx.error||Error("Archivio navdata non disponibile"))};
      };
    });
  }
  async function load(){
    if(!dbTask)dbTask=(async()=>{
      try{const raw=await store("get");if(raw){database=engine.compile(raw);rawData=raw;dbStamp=String(raw.importId||database.airac+"|"+database.source)}}catch(e){loadError=e.message}
      msg(sourceNotice()+(loadError?" · "+loadError:""));return database;
    })();
    return dbTask;
  }
  const slots=[["sid","mapSid","dep","depRwy","SID"],["star","mapStar","dest","arrRwy","STAR"],["altSid","mapAltSid","dest","altDepRwy","SID"],["altStar","mapAltStar","altn","altnRwy","STAR"]];
  const prevSelectors=updateProcedureSelectors;
  updateProcedureSelectors=async function(){
    await load();
    if(!database){
      await prevSelectors();
      const note=$n("mapProcNote");if(note)note.textContent="Le plate restano consultabili. Per routing direzionale e procedure complete serve NAVDATA strutturato.";
      msg(sourceNotice());return;
    }
    v19ProcChoices={sid:[],star:[],altSid:[],altStar:[]};
    for(const [slot,control,apt,rwy,kind] of slots){
      const sel=$n(control);if(!sel)continue;
      const old=mapPlan[slot],matching=[...database.procedures.values()].filter(p=>p.kind===kind&&p.airport===up(mapPlan[apt])&&p.runway===up(mapPlan[rwy]));
      sel.replaceChildren(new Option("— "+kind+" —",""));
      matching.sort((a,b)=>a.name.localeCompare(b.name)).forEach(p=>{
        const option=new Option(p.name+(p.transition?" · "+p.transition:"")+(p.problem?" · incompleta":""),p.id);
        option.disabled=!!p.problem;sel.add(option);
      });
      const direct=matching.find(p=>p.id===old&&!p.problem),names=matching.filter(p=>p.name===up(old)&&!p.problem);
      sel.value=direct?direct.id:names.length===1?names[0].id:"";sel.disabled=false;mapPlan[slot]=sel.value;
    }
    const note=$n("mapProcNote");if(note)note.textContent="Procedure codificate · scegli pista, SID, STAR e FL. Nessuna retta inventata tra STAR e aeroporto.";
    msg(sourceNotice());saveMapState();renderMapRoute();
  };
  v19RefreshProcedureOverlays=async function(){
    v19ProcOverlayToken++;v19ProcOverlays=[];v19ProcPoints=[];renderMapOverlay();
  };
  // Chart hotspots remain clickable, but no inferred edges are ever made.
  buildMapGraph=function(){
    const pts=new Map((mapData?.entities||[]).filter(e=>e.type==="point").map(e=>[e.label,e]));
    mapGraph={points:pts,graph:new Map()};
  };
  mapAddAirwayNeighbours=function(){toast("Seleziona un segmento pubblicato tramite NAVDATA; nessun collegamento per vicinanza")};
  if(typeof v20AirwayStats==="function")v20AirwayStats=function(label){
    const segs=database?.segments.filter(e=>e.airway===up(label))||[];
    const unique=new Map();
    for(const e of segs){const k=[e.from,e.to].sort().join("|");unique.set(k,e.d)}
    const levels=[...new Set(segs.map(e=>e.meaFL).filter(Number.isFinite))].sort((a,b)=>a-b);
    return {mea:levels.length?"FL"+levels[0]+(levels.length>1?" – FL"+levels.at(-1):""):"—",length:segs.length?[...unique.values()].reduce((a,b)=>a+b,0).toFixed(1)+" NM":"—",type:v20AirwayClass(label),segments:segs.length};
  };
  function spec(alt){
    const value=$n("routeCruiseFL")?.value;
    const level=value==null||value.trim()===""?NaN:Number(value);
    return {dep:mapPlan[alt?"dest":"dep"],dest:mapPlan[alt?"altn":"dest"],depRwy:mapPlan[alt?"altDepRwy":"depRwy"],arrRwy:mapPlan[alt?"altnRwy":"arrRwy"],sid:mapPlan[alt?"altSid":"sid"],star:mapPlan[alt?"altStar":"star"],level};
  }
  function signature(s){return JSON.stringify([dbStamp,s.dep,s.dest,s.depRwy,s.arrRwy,s.sid,s.star,s.level])}
  function currentRoute(route,alt){return !!(database&&route?.length>1&&route[0].routingSignature===signature(spec(alt)))}
  function projected(p){const q=v19ProjectGeo(p.lat,p.lon);return q&&Number.isFinite(q.x)&&Number.isFinite(q.y)?q:null}
  function node(id){
    const p=database.points.get(id),q=projected(p);
    if(!q)throw Error("Proiezione ENR non disponibile per "+p.ident);
    return {id:p.id,label:p.ident,type:p.kind==="APT"?"airport":"point",lat:p.lat,lon:p.lon,x:q.x,y:q.y,source:"navdata",name:p.airport||""};
  }
  function generate(alt){
    const s=spec(alt),r=engine.route(database,s),route=[node(r.start)];
    route[0].routingSignature=signature(s);route[0].via=r.sid.name;route[0].terminalPhase="SID";
    for(const l of r.legs){
      const n=node(l.to);n.via=l.via;n.legType=l.type;n.terminalPhase=l.phase;
      n.legGeometry=l.geometry.map(p=>({lat:p.lat,lon:p.lon}));n.legDistanceNm=l.distanceNm;
      n.courseTrue=l.courseTrue??null;n.minFL=l.minFL??null;n.flightLevel=l.flightLevel??null;route.push(n);
    }
    return route;
  }
  buildRouteFromGraph=function(dep,dest,sid,star){
    try{
      const alt=dep===mapPlan.dest&&dest===mapPlan.altn&&sid===mapPlan.altSid&&star===mapPlan.altStar;
      return {route:generate(alt)};
    }catch(e){return {error:e.message}}
  };
  async function suggest(alt,quiet){
    syncMapPlanFromUI();
    await load();await ensureMapData();
    try{
      const route=generate(alt);
      if(alt)mapAltRoute=route;else mapRoute=route;
      saveMapState();renderMapRoute();mapCenterRoute(alt?"alt":"main");
      if(!quiet)toast("Percorso da NAVDATA "+database.airac+" · verificare AIP/RAD/IFPS");
      return true;
    }catch(e){msg(sourceNotice()+" · "+e.message);if(!quiet)toast(e.message);return false}
  }
  mapSuggestRoute=()=>suggest(false,false);
  mapSuggestAlternate=(quiet=false)=>suggest(true,quiet);
  // A leg is drawn from its own geometry. The renderer never fills a gap with an invented leg.
  renderMapOverlay=function(){
    const svg=$n("mapOverlay");if(!svg||!mapData)return;
    const els=[],zr=Math.max(.65,mapZoom);
    function draw(route,alt){
      if(!currentRoute(route,alt))return;
      for(let i=1;i<route.length;i++){
        const geom=route[i].legGeometry;
        if(!Array.isArray(geom)||geom.length<2)continue;
        const xy=geom.map(projected);if(xy.some(p=>!p))continue;
        const d=xy.map((p,j)=>(j?"L ":"M ")+p.x.toFixed(2)+" "+p.y.toFixed(2)).join(" ");
        els.push('<path class="'+(alt?"v30-alt":"v30-main")+'" d="'+d+'"/>');
      }
    }
    draw(mapRoute,false);draw(mapAltRoute,true);
    for(const a of mapData.entities.filter(e=>e.type==="airport")){
      els.push('<circle class="airport-pin" cx="'+a.x+'" cy="'+a.y+'" r="'+16/zr+'"/>');
      if(mapZoom>=1.35)els.push('<text class="airport-label" x="'+(a.x+20/zr)+'" y="'+(a.y-14/zr)+'" font-size="'+31/zr+'">'+esc(a.label)+'</text>');
    }
    for(const [kind,code] of [["dep",mapPlan.dep],["dest",mapPlan.dest],["altn",mapPlan.altn]]){
      const a=airportEntity(code);if(a)els.push('<circle class="'+kind+'-halo" cx="'+a.x+'" cy="'+a.y+'" r="'+26/zr+'"/>');
    }
    if(mapSelected&&Number.isFinite(mapSelected.x)&&Number.isFinite(mapSelected.y)){
      els.push('<circle class="selected-halo" cx="'+mapSelected.x+'" cy="'+mapSelected.y+'" r="'+24/zr+'"/>');
      els.push('<text class="selected-label" x="'+(mapSelected.x+24/zr)+'" y="'+(mapSelected.y+8/zr)+'" font-size="'+34/zr+'">'+esc(mapSelected.label)+'</text>');
    }
    svg.innerHTML=els.join("");
  };
  // Use the very same leg geometry and fixes in the Navlog; no chord distance for an arc.
  const prevBuildLegs=buildNavLegs;
  buildNavLegs=function(route){
    const legs=prevBuildLegs(route);
    legs.forEach((l,i)=>{
      const n=route[i+1];if(n?.source!=="navdata")return;
      if(Number.isFinite(n.legDistanceNm))l.dist=n.legDistanceNm;
      if(n.terminalPhase==="SID")l.phase="CLB";
      else if(n.terminalPhase==="STAR")l.phase="DES";
      else l.phase="CRZ";
      if(Number.isFinite(n.courseTrue))l.course=n.courseTrue;
      else if(n.legGeometry?.length>2)l.course=null;
      if(Number.isFinite(n.flightLevel))l.alt="FL"+n.flightLevel;
    });
    return legs;
  };
  const oldNav=sendToNavlog;
  sendToNavlog=async function(){
    await load();syncMapPlanFromUI();
    if(!currentRoute(mapRoute,false)){const ok=await suggest(false,false);if(!ok)return}
    if(mapPlan.altn&&!currentRoute(mapAltRoute,true)){const ok=await suggest(true,false);if(!ok)return}
    return oldNav();
  };
  const oldChange=mapProcedureChanged;
  mapProcedureChanged=function(){oldChange();msg(sourceNotice()+" · ricalcolare la rotta dopo ogni modifica");renderMapOverlay()};
  const oldStrip=renderRouteStrip;
  renderRouteStrip=function(id,route,alt){
    if(!database||!currentRoute(route,alt)){
      oldStrip(id,route,alt);
      if(route?.length){const box=$n(id);if(box){const e=document.createElement("span");e.className="small muted";e.textContent=" · precedente/non verificata";box.appendChild(e)}}
      return;
    }
    const box=$n(id);if(!box)return;
    box.innerHTML=route.map((r,i)=>'<span class="route-chip">'+esc(r.label)+(r.via?' <small>'+esc(r.via)+'</small>':'')+'<button onclick="mapRemoveRoute('+i+','+!!alt+')">×</button></span>').join("");
  };
  const oldRemove=mapRemoveRoute;
  mapRemoveRoute=function(i,alt=false){
    const route=alt?mapAltRoute:mapRoute;
    if(route?.[0]?.routingSignature)delete route[0].routingSignature;
    oldRemove(i,alt);
  };
  const oldAdd=mapAddEntity;
  mapAddEntity=function(label,type){
    if(mapRoute?.[0]?.routingSignature)delete mapRoute[0].routingSignature;
    oldAdd(label,type);
  };
  const flInput=$n("routeCruiseFL");
  if(flInput){
    flInput.value=mapPlan.cruiseFL??"";
    flInput.addEventListener("change",()=>{mapPlan.cruiseFL=flInput.value;saveMapState();renderMapRoute();msg(sourceNotice()+" · ricalcolare la rotta")});
  }
  const importInput=$n("routingDataFile");
  if(importInput)importInput.addEventListener("change",async()=>{
    const f=importInput.files?.[0];if(!f)return;
    try{
      await load();
      const raw=JSON.parse(await f.text()),checked=engine.compile(raw);
      raw.importId=crypto.randomUUID?crypto.randomUUID():String(Date.now());
      await store("put",raw);
      rawData=raw;database=checked;dbStamp=raw.importId;loadError="";
      await ensureMapData();await updateProcedureSelectors();renderMapRoute();
      toast("NAVDATA "+checked.airac+" importato · "+checked.segments.length+" segmenti");
    }catch(e){toast("NAVDATA: "+e.message);msg(sourceNotice()+" · "+e.message)}
    finally{importInput.value=""}
  });
  load().then(()=>{if(mapData)updateProcedureSelectors()});
})();
