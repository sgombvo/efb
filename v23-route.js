
(function(){
  function baseFix(name){
    var n=String(name||"").toUpperCase().replace(/\s+/g,"");
    var m=n.match(/^([A-Z]{3,8}?)(\d{1,2}[A-Z])$/);
    return m?m[1]:n.replace(/\d{1,2}[A-Z]$/,"");
  }

  function overlay(name,kind,airportCode){
    if(!name)return null;
    return (v19ProcOverlays||[]).find(function(o){
      return o.procName===name && (!kind||o.kind===kind) && (!airportCode||o.airportCode===airportCode);
    }) || (v19ProcOverlays||[]).find(function(o){return o.procName===name;}) || null;
  }

  function procedurePointEntity(p,kind,procName,role){
    if(!p)return null;
    var c=(Number.isFinite(p.lat)&&Number.isFinite(p.lon))?{lat:p.lat,lon:p.lon}:entityCoords(p);
    return {
      label:p.label,type:"proc-point",
      lat:c.lat,lon:c.lon,x:p.x,y:p.y,
      name:kind+" "+procName,procName:procName,
      terminalPhase:kind,routeRole:role,
      via:procName,estimated:!!p.estimated
    };
  }

  function prefixScore(label,base){
    label=String(label||"").toUpperCase();
    base=String(base||"").toUpperCase();
    if(label===base)return 1000;
    if(label.startsWith(base))return 900-(label.length-base.length)*10;
    if(base.startsWith(label))return 820-(base.length-label.length)*10;
    var common=0;
    while(common<Math.min(label.length,base.length)&&label[common]===base[common])common++;
    return common>=4?common*60-Math.abs(label.length-base.length)*10:-1;
  }

  function transitionFor(procName,kind,airportCode){
    if(!procName)return null;
    var ov=overlay(procName,kind,airportCode),base=baseFix(procName);
    if(!ov||!mapGraph)return null;

    var pts=(ov.points||[]).filter(function(p){return p&&p.label&&Number.isFinite(p.x)&&Number.isFinite(p.y);});
    var graph=mapGraph.points;

    if(graph.has(base)){
      var exact=pts.find(function(p){return p.label===base;})||graph.get(base);
      return {
        point:procedurePointEntity(exact,kind,procName,kind==="SID"?"sid-transition":"star-transition"),
        graphLabel:base,confidence:"exact"
      };
    }

    var ranked=[];
    pts.forEach(function(p){
      if(!graph.has(p.label))return;
      var score=prefixScore(p.label,base);
      if(ov.routeFixes&&ov.routeFixes.indexOf(p.label)>=0)score+=80;
      if(score>=0)ranked.push({p:p,score:score});
    });
    ranked.sort(function(a,b){return b.score-a.score;});

    if(ranked.length&&ranked[0].score>=850){
      return {
        point:procedurePointEntity(ranked[0].p,kind,procName,kind==="SID"?"sid-transition":"star-transition"),
        graphLabel:ranked[0].p.label,confidence:"prefix"
      };
    }

    var shared=pts.filter(function(p){return graph.has(p.label);});
    if(shared.length===1){
      return {
        point:procedurePointEntity(shared[0],kind,procName,kind==="SID"?"sid-transition":"star-transition"),
        graphLabel:shared[0].label,confidence:"single-shared"
      };
    }

    return null;
  }

  function nearestGraphToAirport(airport,maxNm){
    if(!airport||!mapGraph)return null;
    var A=normalizeEntity(airport),best=null,bd=maxNm;
    for(const p of mapGraph.points.values()){
      var d=nmBetween(A,normalizeEntity(p));
      if(Number.isFinite(d)&&d<bd){bd=d;best=p.label;}
    }
    return best;
  }

  function shortest(start,end){
    if(!mapGraph||!mapGraph.points.has(start)||!mapGraph.points.has(end))return null;
    var q=[{node:start,awy:"",cost:0,key:start+"|"}];
    var dist=new Map([[start+"|",0]]),prev=new Map(),best=null;

    while(q.length){
      q.sort(function(a,b){return a.cost-b.cost;});
      var cur=q.shift();
      if(cur.cost!==dist.get(cur.key))continue;
      if(cur.node===end){best=cur;break;}

      var edges=mapGraph.graph.get(cur.node)||[];
      for(var i=0;i<edges.length;i++){
        var e=edges[i],awy=e.airway||"";
        var airwayChange=(cur.awy&&awy&&cur.awy!==awy)?12:0;
        var step=(e.d||0)+airwayChange;
        var key=e.to+"|"+awy,nc=cur.cost+step;
        if(nc<(dist.get(key)==null?Infinity:dist.get(key))){
          dist.set(key,nc);
          prev.set(key,{from:cur.key,node:cur.node,edge:e});
          q.push({node:e.to,awy:awy,cost:nc,key:key});
        }
      }
    }

    if(!best)return null;
    var nodes=[best.node],edges=[],key=best.key;
    while(!(key.startsWith(start+"|")&&nodes[0]===start)){
      var pr=prev.get(key);if(!pr)break;
      edges.unshift(pr.edge);nodes.unshift(pr.node);key=pr.from;
    }
    return nodes[0]===start?{nodes:nodes,edges:edges}:null;
  }

  function graphNode(label,edge){
    var n=routeRef(label,"point");if(!n)return null;
    n.routeRole="enroute";
    if(edge){n.via=edge.airway||"";n.minFL=edge.minFL||null;}
    return n;
  }

  function dedupe(items){
    var out=[];
    items.forEach(function(n){
      if(!n)return;
      var p=out[out.length-1];
      if(p&&p.label===n.label){
        if(n.routeRole&&n.routeRole!=="enroute")out[out.length-1]=n;
        return;
      }
      out.push(n);
    });
    return out;
  }

  buildRouteFromGraph=function(depCode,destCode,startProc,endProc){
    var dep=airportEntity(depCode),dest=airportEntity(destCode);
    if(!dep||!dest)return {error:(!dep?depCode:destCode)+" non è disponibile come aeroporto sulla carta ENR"};

    var sid=startProc?transitionFor(startProc,"SID",depCode):null;
    var star=endProc?transitionFor(endProc,"STAR",destCode):null;

    if(startProc&&!sid)return {error:"SID "+startProc+": transition fix non identificato con sicurezza nella plate. Nessun collegamento inventato."};
    if(endProc&&!star)return {error:"STAR "+endProc+": transition fix non identificato con sicurezza nella plate. Nessun collegamento inventato."};

    var sf=sid?sid.graphLabel:nearestGraphToAirport(dep,60);
    var ef=star?star.graphLabel:nearestGraphToAirport(dest,60);
    if(!sf||!ef)return {error:"Non trovo un ingresso/uscita valido per la rete ATS"};

    var er=shortest(sf,ef);
    if(!er)return {error:"Nessuna connessione ATS ricostruibile tra "+sf+" e "+ef};

    var depRef=routeRef(depCode,"airport");if(depRef)depRef.routeRole="departure-airport";
    var destRef=routeRef(destCode,"airport");if(destRef)destRef.routeRole="destination-airport";

    var route=[depRef];
    if(sid&&sid.point)route.push(sid.point);

    for(var i=0;i<er.nodes.length;i++){
      var lab=er.nodes[i];
      if(sid&&lab===sid.graphLabel&&route.length&&route[route.length-1].label===lab)continue;
      if(star&&lab===star.graphLabel&&i===er.nodes.length-1)continue;
      route.push(graphNode(lab,i>0?er.edges[i-1]:null));
    }

    if(star&&star.point)route.push(star.point);
    route.push(destRef);
    route=dedupe(route);

    return {
      route:route,
      meta:{
        sidTransition:sid?sid.graphLabel:null,
        starTransition:star?star.graphLabel:null,
        sidConfidence:sid?sid.confidence:null,
        starConfidence:star?star.confidence:null
      }
    };
  };

  function svgAdd(svg,tag,attrs,cls,textValue){
    var el=document.createElementNS("http://www.w3.org/2000/svg",tag);
    if(cls)el.setAttribute("class",cls);
    Object.keys(attrs||{}).forEach(function(k){el.setAttribute(k,attrs[k]);});
    if(textValue!=null)el.textContent=textValue;
    svg.appendChild(el);
    return el;
  }

  function enrouteRenderable(route){
    var all=(route||[]).filter(function(n){return Number.isFinite(n&&n.x)&&Number.isFinite(n&&n.y);});
    if(all.length<2)return [];
    var start=0,end=all.length-1;

    if(all[0].routeRole==="departure-airport"&&all[1]&&all[1].routeRole==="sid-transition")start=1;
    if(all[end].routeRole==="destination-airport"&&all[end-1]&&all[end-1].routeRole==="star-transition")end=end-1;

    return all.slice(start,end+1);
  }

  function pathFor(nodes){
    if(nodes.length<2)return "";
    var d="M "+nodes[0].x+" "+nodes[0].y;
    for(var i=1;i<nodes.length;i++)d+=" L "+nodes[i].x+" "+nodes[i].y;
    return d;
  }

  function drawRoute(svg,route,isAlt){
    var nodes=enrouteRenderable(route),d=pathFor(nodes);
    if(d){
      svgAdd(svg,"path",{d:d},isAlt?"v23-alt-casing":"v23-main-casing");
      svgAdd(svg,"path",{d:d},isAlt?"v23-alt":"v23-main");
    }

    var zr=Math.max(.65,mapZoom);
    nodes.forEach(function(n){
      var proc=n.routeRole==="sid-transition"||n.routeRole==="star-transition";
      var size=(proc?8:5.5)/zr;
      svgAdd(svg,"rect",{x:n.x-size,y:n.y-size,width:size*2,height:size*2,transform:"rotate(45 "+n.x+" "+n.y+")"},proc?"v23-node transition":"v23-node");
      if(mapZoom>=1.05||proc){
        svgAdd(svg,"text",{x:n.x+13/zr,y:n.y-10/zr,"font-size":24/zr},proc?"v23-label transition":"v23-label",n.label);
      }
    });

    var first=(route||[])[0],last=(route||[])[(route||[]).length-1];
    [first,last].forEach(function(n){
      if(!n||!Number.isFinite(n.x)||!Number.isFinite(n.y))return;
      var r=10/zr;
      svgAdd(svg,"circle",{cx:n.x,cy:n.y,r:r},"v23-airport");
      svgAdd(svg,"text",{x:n.x+14/zr,y:n.y-12/zr,"font-size":25/zr},"v23-label airport",n.label);
    });
  }

  var oldOverlay=renderMapOverlay;
  renderMapOverlay=function(){
    oldOverlay();
    var svg=document.getElementById("mapOverlay");if(!svg)return;

    svg.querySelectorAll(".route-line,.alt-route-line,.route-halo,.alt-route-halo,.proc-transition-ring,.route-connector,.v22-casing,.v22-main,.v22-alt-casing,.v22-alt,.v22-join,.v22-node,.v22-label").forEach(function(n){n.remove();});

    drawRoute(svg,mapRoute,false);
    drawRoute(svg,mapAltRoute,true);
  };

  mapSuggestRoute=async function(){
    syncMapPlanFromUI();
    await ensureMapData();
    if(!mapPlan.dep||!mapPlan.dest)return toast("Inserisci DEP e DEST nei campi sopra");
    await v19RefreshProcedureOverlays();

    var res=buildRouteFromGraph(mapPlan.dep,mapPlan.dest,mapPlan.sid,mapPlan.star);
    if(res.error)return toast(res.error);

    mapRoute=res.route;saveMapState();renderMapRoute();mapCenterRoute("main");
    toast("Route v23 · overlay SID/STAR + rete ATS dai transition fix");
    return true;
  };

  mapSuggestAlternate=async function(quiet){
    syncMapPlanFromUI();
    await ensureMapData();
    if(!mapPlan.dest||!mapPlan.altn){if(!quiet)toast("Inserisci DEST e ALTN");return false;}
    await v19RefreshProcedureOverlays();

    var res=buildRouteFromGraph(mapPlan.dest,mapPlan.altn,mapPlan.altSid,mapPlan.altStar);
    if(res.error){if(!quiet)toast(res.error);return false;}

    mapAltRoute=res.route;saveMapState();renderMapRoute();
    if(!quiet){mapCenterRoute("alt");toast("ALTN v23 · overlay procedure + rete ATS");}
    return true;
  };
})();
