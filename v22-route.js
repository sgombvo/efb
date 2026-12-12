
(function(){
  var MAX_JOIN=18;
  function baseFix(name){
    var n=String(name||"").toUpperCase().replace(/\s+/g,"");
    var m=n.match(/^([A-Z]{3,8}?)(\d{1,2}[A-Z])$/);
    return m?m[1]:n.replace(/\d{1,2}[A-Z]$/,"");
  }
  function overlay(name,kind,airport){
    if(!name)return null;
    return (v19ProcOverlays||[]).find(function(o){return o.procName===name&&(!kind||o.kind===kind)&&(!airport||o.airportCode===airport);})
      ||(v19ProcOverlays||[]).find(function(o){return o.procName===name;})||null;
  }
  function procNodes(name,kind,airportCode){
    var ov=overlay(name,kind,airportCode);if(!ov)return [];
    var labels=(ov.routeFixes&&ov.routeFixes.length?ov.routeFixes.slice():(ov.points||[]).map(function(p){return p.label;}));
    var bf=baseFix(name);
    if(bf&&labels.indexOf(bf)<0&&(ov.points||[]).some(function(p){return p.label===bf;}))labels.push(bf);
    var seen=new Set(),pts=[];
    labels.forEach(function(label){
      if(seen.has(label))return;seen.add(label);
      var p=(ov.points||[]).find(function(x){return x.label===label;});if(p)pts.push(p);
    });
    var apt=airportEntity(airportCode),A=apt?normalizeEntity(apt):null;
    if(A)pts.sort(function(a,b){
      var da=nmBetween(A,a),db=nmBetween(A,b);
      da=Number.isFinite(da)?da:0;db=Number.isFinite(db)?db:0;
      return kind==="STAR"?db-da:da-db;
    });
    return pts.map(function(p){
      var c=(Number.isFinite(p.lat)&&Number.isFinite(p.lon))?{lat:p.lat,lon:p.lon}:entityCoords(p);
      return {label:p.label,type:"proc-point",lat:c.lat,lon:c.lon,x:p.x,y:p.y,name:kind+" "+name,procName:name,terminalPhase:kind,via:name,estimated:!!p.estimated};
    });
  }
  function safeJoin(nodes,name,forStar){
    var bf=baseFix(name);
    if(bf&&mapGraph&&mapGraph.points.has(bf))return {label:bf,estimated:false};
    var list=forStar?nodes:nodes.slice().reverse();
    for(var i=0;i<list.length;i++)if(mapGraph&&mapGraph.points.has(list[i].label))return {label:list[i].label,estimated:false};
    var ref=forStar?nodes[0]:nodes[nodes.length-1];
    if(!ref||!mapGraph)return null;
    var best=null,bd=MAX_JOIN;
    for(const p of mapGraph.points.values()){
      var d=nmBetween(ref,normalizeEntity(p));
      if(Number.isFinite(d)&&d<bd){bd=d;best=p.label;}
    }
    return best?{label:best,estimated:true,d:bd}:null;
  }
  function shortest(start,end){
    if(!mapGraph||!mapGraph.points.has(start)||!mapGraph.points.has(end))return null;
    var q=[{node:start,awy:"",cost:0,key:start+"|"}],dist=new Map([[start+"|",0]]),prev=new Map(),best=null;
    while(q.length){
      q.sort(function(a,b){return a.cost-b.cost;});
      var cur=q.shift();
      if(cur.cost!==dist.get(cur.key))continue;
      if(cur.node===end){best=cur;break;}
      var edges=mapGraph.graph.get(cur.node)||[];
      for(var i=0;i<edges.length;i++){
        var e=edges[i],awy=e.airway||"",change=(cur.awy&&awy&&cur.awy!==awy)?10:0,step=(e.d||0)+change,key=e.to+"|"+awy,nc=cur.cost+step;
        if(nc<(dist.get(key)==null?Infinity:dist.get(key))){
          dist.set(key,nc);
          prev.set(key,{from:cur.key,node:cur.node,edge:e});
          q.push({node:e.to,awy:awy,cost:nc,key:key});
        }
      }
    }
    if(!best)return null;
    var nodes=[best.node],edgesOut=[],key=best.key;
    while(!(key.startsWith(start+"|")&&nodes[0]===start)){
      var pr=prev.get(key);if(!pr)break;
      edgesOut.unshift(pr.edge);nodes.unshift(pr.node);key=pr.from;
    }
    return nodes[0]===start?{nodes:nodes,edges:edgesOut}:null;
  }
  function graphNode(label,edge){
    var n=routeRef(label,"point");if(!n)return null;
    if(edge){n.via=edge.airway||"";n.minFL=edge.minFL||null;}
    return n;
  }
  function dedupe(items){
    var out=[];
    items.forEach(function(n){
      if(!n)return;
      var p=out[out.length-1];
      if(p&&p.label===n.label){if(n.terminalPhase)out[out.length-1]=n;return;}
      out.push(n);
    });
    return out;
  }

  buildRouteFromGraph=function(depCode,destCode,startProc,endProc){
    var dep=airportEntity(depCode),dest=airportEntity(destCode);
    if(!dep||!dest)return {error:(!dep?depCode:destCode)+" non è disponibile come aeroporto sulla carta ENR"};
    var sid=startProc?procNodes(startProc,"SID",depCode):[];
    var star=endProc?procNodes(endProc,"STAR",destCode):[];
    if(startProc&&!sid.length)return {error:"SID "+startProc+": punti non ricavabili dalla plate"};
    if(endProc&&!star.length)return {error:"STAR "+endProc+": punti non ricavabili dalla plate"};

    var sj=startProc?safeJoin(sid,startProc,false):null;
    var ej=endProc?safeJoin(star,endProc,true):null;
    if(startProc&&!sj)return {error:"SID "+startProc+": nessun transition fix collegabile entro "+MAX_JOIN+" NM"};
    if(endProc&&!ej)return {error:"STAR "+endProc+": nessun transition fix collegabile entro "+MAX_JOIN+" NM"};

    var sf=sj?sj.label:nearestPointToEntity(dep,60);
    var ef=ej?ej.label:nearestPointToEntity(dest,60);
    if(!sf||!ef)return {error:"Non trovo ingresso/uscita validi per la rete ATS"};
    var er=shortest(sf,ef);
    if(!er)return {error:"Nessuna connessione ATS coerente tra "+sf+" e "+ef};

    var route=[routeRef(depCode,"airport")].concat(sid);
    for(var i=0;i<er.nodes.length;i++){
      var lab=er.nodes[i];
      if(route.length&&route[route.length-1].label===lab)continue;
      if(star.length&&i===er.nodes.length-1&&star[0].label===lab)continue;
      route.push(graphNode(lab,i>0?er.edges[i-1]:null));
    }
    route=route.concat(star).concat([routeRef(destCode,"airport")]);
    route=dedupe(route);

    if(sj&&sj.estimated&&sid.length){sid[sid.length-1].joinEstimated=true;sid[sid.length-1].joinLabel=sj.label;}
    if(ej&&ej.estimated&&star.length){star[0].joinEstimated=true;star[0].joinLabel=ej.label;}

    return {route:route,meta:{sidEstimated:!!(sj&&sj.estimated),starEstimated:!!(ej&&ej.estimated)}};
  };

  function pts(route){return (route||[]).filter(function(n){return Number.isFinite(n&&n.x)&&Number.isFinite(n&&n.y);});}
  function smooth(group){
    if(group.length<2)return"";
    var d="M "+group[0].x+" "+group[0].y;
    if(group.length===2)return d+" L "+group[1].x+" "+group[1].y;
    for(var i=1;i<group.length-1;i++){var p=group[i],n=group[i+1];d+=" Q "+p.x+" "+p.y+" "+((p.x+n.x)/2)+" "+((p.y+n.y)/2);}
    var last=group[group.length-1];return d+" T "+last.x+" "+last.y;
  }
  function pathD(route){
    var a=pts(route);if(a.length<2)return"";
    var d="",i=0;
    while(i<a.length-1){
      var phase=a[i+1].terminalPhase||a[i].terminalPhase||"";
      if(phase){
        var g=[a[i]],j=i+1;
        while(j<a.length&&(a[j].terminalPhase===phase||(j===a.length-1&&a[j].type==="airport"))){g.push(a[j]);j++;}
        d+=(d?" ":"")+smooth(g);i=Math.max(i+1,j-1);
      }else{d+=(d?" ":"")+"M "+a[i].x+" "+a[i].y+" L "+a[i+1].x+" "+a[i+1].y;i++;}
    }
    return d;
  }
  function add(svg,tag,attrs,cls,textValue){
    var el=document.createElementNS("http://www.w3.org/2000/svg",tag);if(cls)el.setAttribute("class",cls);
    Object.keys(attrs||{}).forEach(function(k){el.setAttribute(k,attrs[k]);});if(textValue!=null)el.textContent=textValue;svg.appendChild(el);return el;
  }
  function draw(svg,route,isAlt){
    var d=pathD(route);if(!d)return;
    add(svg,"path",{d:d},isAlt?"v22-alt-casing":"v22-casing");add(svg,"path",{d:d},isAlt?"v22-alt":"v22-main");
    var zr=Math.max(.65,mapZoom);
    pts(route).forEach(function(n){
      var ap=n.type==="airport",pp=n.type==="proc-point",sz=(ap?9:pp?7:5)/zr,cls="v22-node"+(ap?" airport":pp?" proc":"");
      if(ap)add(svg,"circle",{cx:n.x,cy:n.y,r:sz*1.25},cls);
      else add(svg,"rect",{x:n.x-sz,y:n.y-sz,width:sz*2,height:sz*2,transform:"rotate(45 "+n.x+" "+n.y+")"},cls);
      if(mapZoom>=1.05||ap||pp)add(svg,"text",{x:n.x+12/zr,y:n.y-10/zr,"font-size":24/zr},"v22-label"+(ap?" airport":pp?" proc":""),n.label);
      if(n.joinEstimated&&n.joinLabel){var j=entityByLabel(n.joinLabel,"point");if(j)add(svg,"path",{d:"M "+n.x+" "+n.y+" L "+j.x+" "+j.y},"v22-join");}
    });
  }
  var oldOverlay=renderMapOverlay;
  renderMapOverlay=function(){
    oldOverlay();var svg=document.getElementById("mapOverlay");if(!svg)return;
    svg.querySelectorAll(".route-line,.alt-route-line,.route-halo,.alt-route-halo,.proc-transition-ring,.route-connector").forEach(function(n){n.remove();});
    draw(svg,mapRoute,false);draw(svg,mapAltRoute,true);
  };

  mapSuggestRoute=async function(){
    syncMapPlanFromUI();await ensureMapData();if(!mapPlan.dep||!mapPlan.dest)return toast("Inserisci DEP e DEST nei campi sopra");
    await v19RefreshProcedureOverlays();var res=buildRouteFromGraph(mapPlan.dep,mapPlan.dest,mapPlan.sid,mapPlan.star);if(res.error)return toast(res.error);
    mapRoute=res.route;saveMapState();renderMapRoute();mapCenterRoute("main");toast(res.meta&&(res.meta.sidEstimated||res.meta.starEstimated)?"Route G1000 · join tratteggiato = stimato":"Route G1000 · SID/STAR integrate");return true;
  };
  mapSuggestAlternate=async function(quiet){
    syncMapPlanFromUI();await ensureMapData();if(!mapPlan.dest||!mapPlan.altn){if(!quiet)toast("Inserisci DEST e ALTN");return false;}
    await v19RefreshProcedureOverlays();var res=buildRouteFromGraph(mapPlan.dest,mapPlan.altn,mapPlan.altSid,mapPlan.altStar);if(res.error){if(!quiet)toast(res.error);return false;}
    mapAltRoute=res.route;saveMapState();renderMapRoute();if(!quiet){mapCenterRoute("alt");toast("ALTN route · procedure integrate");}return true;
  };
})();
