
(function(){
  var vectorCache=new Map();

  function baseFix(name){
    var n=String(name||"").toUpperCase().replace(/\s+/g,"");
    var m=n.match(/^([A-Z]{3,8}?)(\d{1,2}[A-Z])$/);
    return m?m[1]:n.replace(/\d{1,2}[A-Z]$/,"");
  }

  function overlay(name,kind,airportCode){
    if(!name)return null;
    return (v19ProcOverlays||[]).find(function(o){
      return o.procName===name&&(!kind||o.kind===kind)&&(!airportCode||o.airportCode===airportCode);
    })||(v19ProcOverlays||[]).find(function(o){return o.procName===name;})||null;
  }

  function mul(a,b){
    return [
      a[0]*b[0]+a[2]*b[1],
      a[1]*b[0]+a[3]*b[1],
      a[0]*b[2]+a[2]*b[3],
      a[1]*b[2]+a[3]*b[3],
      a[0]*b[4]+a[2]*b[5]+a[4],
      a[1]*b[4]+a[3]*b[5]+a[5]
    ];
  }
  function apply(m,x,y){
    return {x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]};
  }
  function inverseSimilarity(t,mx,my){
    var dx=mx-t.tx,dy=my-t.ty,den=t.a*t.a+t.b*t.b;
    if(!Number.isFinite(den)||den<1e-10)return null;
    return {x:(t.a*dx+t.b*dy)/den,y:(-t.b*dx+t.a*dy)/den};
  }

  function parseConstructPath(args,ctm,vp){
    if(!args||!args[0]||!args[1])return [];
    var OPS=pdfjsLib.OPS||{},ops=args[0],data=args[1],di=0;
    var pageMatrix=mul(vp.transform,ctm),paths=[],cur=null,current=null,start=null;

    function point(x,y){return apply(pageMatrix,Number(x)||0,Number(y)||0);}
    function ensure(){if(!cur){cur={cmds:[],closed:false};paths.push(cur);}}
    function move(x,y){
      var p=point(x,y);cur={cmds:[{c:"M",p:p}],closed:false};paths.push(cur);current=p;start=p;
    }
    function line(x,y){
      ensure();var p=point(x,y);cur.cmds.push({c:"L",p:p});current=p;if(!start)start=p;
    }
    function curveMapped(c1,c2,p){
      ensure();
      cur.cmds.push({c:"C",c1:c1,c2:c2,p:p});current=p;if(!start)start=p;
    }
    function curve(c1x,c1y,c2x,c2y,x,y){
      curveMapped(point(c1x,c1y),point(c2x,c2y),point(x,y));
    }
    function close(){
      if(cur){cur.cmds.push({c:"Z"});cur.closed=true;if(start)current=start;}
    }

    for(var i=0;i<ops.length;i++){
      var op=ops[i];
      if(op===OPS.moveTo){move(data[di++],data[di++]);}
      else if(op===OPS.lineTo){line(data[di++],data[di++]);}
      else if(op===OPS.curveTo){curve(data[di++],data[di++],data[di++],data[di++],data[di++],data[di++]);}
      else if(op===OPS.curveTo2){
        var x2=data[di++],y2=data[di++],x3=data[di++],y3=data[di++];
        var c2=point(x2,y2),p2=point(x3,y3),c1=current||c2;
        curveMapped(c1,c2,p2);
      }
      else if(op===OPS.curveTo3){
        var x1=data[di++],y1=data[di++],x3b=data[di++],y3b=data[di++];
        var c1b=point(x1,y1),p3=point(x3b,y3b);
        curveMapped(c1b,p3,p3);
      }
      else if(op===OPS.rectangle){
        var x=data[di++],y=data[di++],w=data[di++],h=data[di++];
        move(x,y);line(x+w,y);line(x+w,y+h);line(x,y+h);close();
      }
      else if(op===OPS.closePath){close();}
    }
    return paths.filter(function(p){return p.cmds.length>=2;});
  }

  function flatten(path){
    var out=[],current=null,start=null;
    function push(p){if(!p)return;out.push({x:p.x,y:p.y});current={x:p.x,y:p.y};}
    path.cmds.forEach(function(cmd){
      if(cmd.c==="M"){push(cmd.p);start={x:cmd.p.x,y:cmd.p.y};}
      else if(cmd.c==="L"){push(cmd.p);}
      else if(cmd.c==="C"){
        var p0=current||cmd.c1;
        for(var s=1;s<=10;s++){
          var t=s/10,u=1-t;
          var x=u*u*u*p0.x+3*u*u*t*cmd.c1.x+3*u*t*t*cmd.c2.x+t*t*t*cmd.p.x;
          var y=u*u*u*p0.y+3*u*u*t*cmd.c1.y+3*u*t*t*cmd.c2.y+t*t*t*cmd.p.y;
          push({x:x,y:y});
        }
      }else if(cmd.c==="Z"&&start){push(start);}
    });
    return out;
  }

  function pathStats(path){
    var poly=flatten(path),len=0,minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(var i=0;i<poly.length;i++){
      var p=poly[i];minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);
      if(i)len+=Math.hypot(p.x-poly[i-1].x,p.y-poly[i-1].y);
    }
    return {poly:poly,len:len,minX:minX,minY:minY,maxX:maxX,maxY:maxY};
  }

  function pointSegmentDistance(p,a,b){
    var dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
    if(den<=1e-9)return Math.hypot(p.x-a.x,p.y-a.y);
    var t=((p.x-a.x)*dx+(p.y-a.y)*dy)/den;t=Math.max(0,Math.min(1,t));
    return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy));
  }
  function pointPolylineDistance(p,poly){
    if(!poly||!poly.length)return Infinity;
    if(poly.length===1)return Math.hypot(p.x-poly[0].x,p.y-poly[0].y);
    var best=Infinity;
    for(var i=1;i<poly.length;i++)best=Math.min(best,pointSegmentDistance(p,poly[i-1],poly[i]));
    return best;
  }
  function endpoints(poly){
    if(!poly||!poly.length)return [];
    return poly.length===1?[poly[0]]:[poly[0],poly[poly.length-1]];
  }
  function connected(a,b,tol){
    var ea=endpoints(a.stats.poly),eb=endpoints(b.stats.poly);
    for(var i=0;i<ea.length;i++)if(pointPolylineDistance(ea[i],b.stats.poly)<=tol)return true;
    for(var j=0;j<eb.length;j++)if(pointPolylineDistance(eb[j],a.stats.poly)<=tol)return true;
    return false;
  }

  async function extractVectorPaths(chart,ov){
    var key=chart.id+"|"+ov.procName+"|"+ov.kind;
    if(vectorCache.has(key))return vectorCache.get(key);

    try{
      var pdf=await getPDF(chart.docId),pg=await pdf.getPage(chart.page),vp=pg.getViewport({scale:1});
      var opList=await pg.getOperatorList(),OPS=pdfjsLib.OPS||{};
      if(OPS.constructPath==null){vectorCache.set(key,[]);return [];}

      var anchorPairs=(ov.points||[]).filter(function(p){
        return Number.isFinite(p.px)&&Number.isFinite(p.py)&&Number.isFinite(p.x)&&Number.isFinite(p.y);
      }).map(function(p){return {px:p.px,py:p.py,mx:p.x,my:p.y,label:p.label};});
      var t=v19SolveSimilarity(anchorPairs);
      if(!t){vectorCache.set(key,[]);return [];}

      var wanted=new Set((ov.routeFixes||[]).filter(Boolean));
      wanted.add(baseFix(ov.procName));
      var fixAnchors=(ov.points||[]).filter(function(p){
        return wanted.has(p.label)&&Number.isFinite(p.px)&&Number.isFinite(p.py);
      }).map(function(p){return {x:p.px,y:p.py,label:p.label};});
      if(!fixAnchors.length){
        fixAnchors=(ov.points||[]).filter(function(p){
          return Number.isFinite(p.px)&&Number.isFinite(p.py)&&mapGraph&&mapGraph.points.has(p.label);
        }).map(function(p){return {x:p.px,y:p.py,label:p.label};});
      }
      if(!fixAnchors.length){vectorCache.set(key,[]);return [];}

      var airport=airportEntity(ov.airportCode),airportPage=null;
      if(airport&&Number.isFinite(airport.x)&&Number.isFinite(airport.y))airportPage=inverseSimilarity(t,airport.x,airport.y);

      var xs=fixAnchors.map(function(p){return p.x;}),ys=fixAnchors.map(function(p){return p.y;});
      if(airportPage){xs.push(airportPage.x);ys.push(airportPage.y);}
      var margin=Math.max(70,Math.min(vp.width,vp.height)*.15);
      var region={minX:Math.max(0,Math.min.apply(null,xs)-margin),maxX:Math.min(vp.width,Math.max.apply(null,xs)+margin),minY:Math.max(0,Math.min.apply(null,ys)-margin),maxY:Math.min(vp.height,Math.max.apply(null,ys)+margin)};

      var ctm=[1,0,0,1,0,0],stack=[],lineWidth=1,pending=[],candidates=[];
      function finalize(stroked){
        if(!stroked){pending=[];return;}
        pending.forEach(function(path){
          var st=pathStats(path);
          if(st.poly.length<2||st.len<10)return;
          if(st.maxX<region.minX||st.minX>region.maxX||st.maxY<region.minY||st.minY>region.maxY)return;
          var wide=st.maxX-st.minX,tall=st.maxY-st.minY;
          if((wide>vp.width*.82&&tall<5)||(tall>vp.height*.82&&wide<5))return;
          if(path.closed&&wide>vp.width*.65&&tall>vp.height*.65)return;
          candidates.push({path:path,stats:st,lineWidth:lineWidth});
        });
        pending=[];
      }

      for(var i=0;i<opList.fnArray.length;i++){
        var fn=opList.fnArray[i],args=opList.argsArray[i]||[];
        if(fn===OPS.save){stack.push({ctm:ctm.slice(),lineWidth:lineWidth});}
        else if(fn===OPS.restore){var s=stack.pop();if(s){ctm=s.ctm;lineWidth=s.lineWidth;}}
        else if(fn===OPS.transform){ctm=mul(ctm,args);}
        else if(fn===OPS.setLineWidth){lineWidth=Math.abs(Number(args[0])||1);}
        else if(fn===OPS.constructPath){pending=pending.concat(parseConstructPath(args,ctm,vp));}
        else if(fn===OPS.stroke||fn===OPS.closeStroke||fn===OPS.fillStroke||fn===OPS.eoFillStroke||fn===OPS.closeFillStroke||fn===OPS.closeEOFillStroke){finalize(true);}
        else if(fn===OPS.endPath||fn===OPS.fill||fn===OPS.eoFill){finalize(false);}
      }
      finalize(false);
      if(!candidates.length){vectorCache.set(key,[]);return [];}

      var seedDist=Math.max(26,Math.min(vp.width,vp.height)*.065),selected=new Set();
      fixAnchors.forEach(function(anchor){
        var best=null,bestScore=Infinity;
        candidates.forEach(function(c,idx){
          if(c.lineWidth<.2)return;
          var d=pointPolylineDistance(anchor,c.stats.poly);
          if(d>seedDist)return;
          var score=d-Math.min(4,c.lineWidth)*7-Math.min(180,c.stats.len)*.025;
          if(score<bestScore){bestScore=score;best=idx;}
        });
        if(best!=null)selected.add(best);
      });

      if(!selected.size){vectorCache.set(key,[]);return [];}

      var seedWidths=Array.from(selected).map(function(i){return candidates[i].lineWidth;}).sort(function(a,b){return a-b;});
      var median=seedWidths[Math.floor(seedWidths.length/2)]||.5,minWidth=Math.max(.18,median*.45);
      var connectTol=Math.max(5,Math.min(vp.width,vp.height)*.012);

      var changed=true,loops=0;
      while(changed&&loops++<20){
        changed=false;
        for(var ci=0;ci<candidates.length;ci++){
          if(selected.has(ci)||candidates[ci].lineWidth<minWidth)continue;
          var cand=candidates[ci];
          var touches=false;
          for(const si of selected){
            if(connected(cand,candidates[si],connectTol)){touches=true;break;}
          }
          if(touches){selected.add(ci);changed=true;}
        }
      }

      var picked=Array.from(selected).map(function(i){return candidates[i];});
      picked=picked.filter(function(c){
        var near=false;
        fixAnchors.forEach(function(a){if(pointPolylineDistance(a,c.stats.poly)<=seedDist*1.35)near=true;});
        if(near)return true;
        for(const other of picked){if(other===c)continue;if(connected(c,other,connectTol*.8))return true;}
        return false;
      });

      function mapPoint(p){return v19ApplySimilarity(t,p.x,p.y);}
      function svgPath(path){
        var d="",current=null,start=null;
        path.cmds.forEach(function(cmd){
          if(cmd.c==="M"){var p=mapPoint(cmd.p);d+="M "+p.x.toFixed(2)+" "+p.y.toFixed(2)+" ";current=p;start=p;}
          else if(cmd.c==="L"){var p=mapPoint(cmd.p);d+="L "+p.x.toFixed(2)+" "+p.y.toFixed(2)+" ";current=p;}
          else if(cmd.c==="C"){
            var a=mapPoint(cmd.c1),b=mapPoint(cmd.c2),p=mapPoint(cmd.p);
            d+="C "+a.x.toFixed(2)+" "+a.y.toFixed(2)+" "+b.x.toFixed(2)+" "+b.y.toFixed(2)+" "+p.x.toFixed(2)+" "+p.y.toFixed(2)+" ";current=p;
          }else if(cmd.c==="Z"){d+="Z ";current=start;}
        });
        return d.trim();
      }

      var out=picked.map(function(c){return {d:svgPath(c.path),width:c.lineWidth};}).filter(function(p){return p.d.length>4;});
      vectorCache.set(key,out);
      return out;
    }catch(e){
      console.warn("Procedure vector extraction",ov&&ov.procName,e);
      vectorCache.set(key,[]);
      return [];
    }
  }

  async function enrichVectors(){
    var ovs=(v19ProcOverlays||[]).slice();
    for(var i=0;i<ovs.length;i++){
      var ov=ovs[i],chart=charts.find(function(c){return c.id===ov.chartId;});
      if(!chart){ov.vectorPaths=[];continue;}
      ov.vectorPaths=await extractVectorPaths(chart,ov);
    }
  }

  function transitionFor(procName,kind,airportCode){
    if(!procName)return null;
    var ov=overlay(procName,kind,airportCode),base=baseFix(procName);
    if(!ov||!mapGraph)return null;
    var pts=(ov.points||[]).filter(function(p){return p&&p.label&&Number.isFinite(p.x)&&Number.isFinite(p.y);});
    if(mapGraph.points.has(base)){
      var exact=pts.find(function(p){return p.label===base;})||mapGraph.points.get(base);
      return {point:exact,graphLabel:base,confidence:"exact"};
    }
    var shared=pts.filter(function(p){return mapGraph.points.has(p.label);});
    var wanted=new Set((ov.routeFixes||[]).concat([base]));
    var preferred=shared.filter(function(p){return wanted.has(p.label);});
    if(preferred.length===1)return {point:preferred[0],graphLabel:preferred[0].label,confidence:"shared"};
    if(shared.length===1)return {point:shared[0],graphLabel:shared[0].label,confidence:"single-shared"};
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
    var q=[{node:start,awy:"",cost:0,key:start+"|"}],dist=new Map([[start+"|",0]]),prev=new Map(),best=null;
    while(q.length){
      q.sort(function(a,b){return a.cost-b.cost;});
      var cur=q.shift();if(cur.cost!==dist.get(cur.key))continue;if(cur.node===end){best=cur;break;}
      var edges=mapGraph.graph.get(cur.node)||[];
      for(var i=0;i<edges.length;i++){
        var e=edges[i],awy=e.airway||"",change=(cur.awy&&awy&&cur.awy!==awy)?12:0,nc=cur.cost+(e.d||0)+change,key=e.to+"|"+awy;
        if(nc<(dist.get(key)==null?Infinity:dist.get(key))){
          dist.set(key,nc);prev.set(key,{from:cur.key,node:cur.node,edge:e});q.push({node:e.to,awy:awy,cost:nc,key:key});
        }
      }
    }
    if(!best)return null;
    var nodes=[best.node],edges=[],key=best.key;
    while(!(key.startsWith(start+"|")&&nodes[0]===start)){
      var pr=prev.get(key);if(!pr)break;edges.unshift(pr.edge);nodes.unshift(pr.node);key=pr.from;
    }
    return nodes[0]===start?{nodes:nodes,edges:edges}:null;
  }

  function routeNode(label,edge){
    var n=routeRef(label,"point");if(!n)return null;
    n.routeRole="enroute";if(edge){n.via=edge.airway||"";n.minFL=edge.minFL||null;}return n;
  }

  buildRouteFromGraph=function(depCode,destCode,startProc,endProc){
    var dep=airportEntity(depCode),dest=airportEntity(destCode);
    if(!dep||!dest)return {error:(!dep?depCode:destCode)+" non è disponibile come aeroporto sulla carta ENR"};

    var sid=startProc?transitionFor(startProc,"SID",depCode):null,star=endProc?transitionFor(endProc,"STAR",destCode):null;
    if(startProc&&!sid)return {error:"SID "+startProc+": transition fix non identificato con sicurezza nella plate"};
    if(endProc&&!star)return {error:"STAR "+endProc+": transition fix non identificato con sicurezza nella plate"};

    var sf=sid?sid.graphLabel:nearestGraphToAirport(dep,60),ef=star?star.graphLabel:nearestGraphToAirport(dest,60);
    if(!sf||!ef)return {error:"Non trovo ingresso/uscita validi per la rete ATS"};
    var er=shortest(sf,ef);if(!er)return {error:"Nessuna connessione ATS ricostruibile tra "+sf+" e "+ef};

    var route=[];
    var depRef=routeRef(depCode,"airport");if(depRef)depRef.routeRole="departure-airport";route.push(depRef);
    if(sid){
      var spt=routeRef(sid.graphLabel,"point")||sid.point;
      if(spt){spt.routeRole="sid-transition";spt.procName=startProc;route.push(spt);}
    }
    for(var i=0;i<er.nodes.length;i++){
      var lab=er.nodes[i];
      if(route.length&&route[route.length-1]&&route[route.length-1].label===lab)continue;
      if(star&&lab===star.graphLabel&&i===er.nodes.length-1)continue;
      route.push(routeNode(lab,i>0?er.edges[i-1]:null));
    }
    if(star){
      var ept=routeRef(star.graphLabel,"point")||star.point;
      if(ept){ept.routeRole="star-transition";ept.procName=endProc;route.push(ept);}
    }
    var destRef=routeRef(destCode,"airport");if(destRef)destRef.routeRole="destination-airport";route.push(destRef);
    route=route.filter(function(x,i,a){return x&&(!i||!a[i-1]||x.label!==a[i-1].label);});
    return {route:route};
  };

  function add(svg,tag,attrs,cls,textValue){
    var el=document.createElementNS("http://www.w3.org/2000/svg",tag);if(cls)el.setAttribute("class",cls);
    Object.keys(attrs||{}).forEach(function(k){el.setAttribute(k,attrs[k]);});
    if(textValue!=null)el.textContent=textValue;svg.appendChild(el);return el;
  }

  function enrouteNodes(route){
    var all=(route||[]).filter(function(n){return Number.isFinite(n&&n.x)&&Number.isFinite(n&&n.y);});
    if(all.length<2)return [];
    var start=0,end=all.length-1;
    if(all[0].routeRole==="departure-airport"&&all[1]&&all[1].routeRole==="sid-transition")start=1;
    if(all[end].routeRole==="destination-airport"&&all[end-1]&&all[end-1].routeRole==="star-transition")end--;
    return all.slice(start,end+1);
  }
  function linePath(nodes){
    if(nodes.length<2)return "";
    var d="M "+nodes[0].x+" "+nodes[0].y;
    for(var i=1;i<nodes.length;i++)d+=" L "+nodes[i].x+" "+nodes[i].y;
    return d;
  }
  function drawEnroute(svg,route,isAlt){
    var nodes=enrouteNodes(route),d=linePath(nodes);if(!d)return;
    add(svg,"path",{d:d},isAlt?"v24-alt-casing":"v24-main-casing");
    add(svg,"path",{d:d},isAlt?"v24-alt":"v24-main");
  }
  function drawProcedureVectors(svg){
    var main=new Set([mapPlan.sid,mapPlan.star].filter(Boolean)),alt=new Set([mapPlan.altSid,mapPlan.altStar].filter(Boolean));
    (v19ProcOverlays||[]).forEach(function(ov){
      var paths=ov.vectorPaths||[],isAlt=alt.has(ov.procName)&&!main.has(ov.procName),cls=isAlt?"v24-proc-alt":"v24-proc-main";
      paths.forEach(function(p){add(svg,"path",{d:p.d},cls);});
      var wanted=new Set((ov.routeFixes||[]).concat([baseFix(ov.procName)]));
      var zr=Math.max(.65,mapZoom);
      (ov.points||[]).forEach(function(p){
        if(!wanted.has(p.label)||!Number.isFinite(p.x)||!Number.isFinite(p.y))return;
        var sz=7/zr;
        add(svg,"rect",{x:p.x-sz,y:p.y-sz,width:sz*2,height:sz*2,transform:"rotate(45 "+p.x+" "+p.y+")"},"v24-proc-node");
        if(mapZoom>=1)add(svg,"text",{x:p.x+12/zr,y:p.y-9/zr,"font-size":23/zr},"v24-proc-label",p.label);
      });
    });
  }

  var oldRender=renderMapOverlay;
  renderMapOverlay=function(){
    oldRender();
    var svg=document.getElementById("mapOverlay");if(!svg)return;
    svg.querySelectorAll(".route-line,.alt-route-line,.route-halo,.alt-route-halo,.proc-transition-ring,.route-connector,.v23-main-casing,.v23-main,.v23-alt-casing,.v23-alt,.v23-node,.v23-airport,.v23-label,.v24-main-casing,.v24-main,.v24-alt-casing,.v24-alt,.v24-proc-main,.v24-proc-alt,.v24-proc-node,.v24-proc-label").forEach(function(n){n.remove();});
    var imgs=Array.from(svg.querySelectorAll("image.proc-plate-layer")),ovs=v19ProcOverlays||[];
    imgs.forEach(function(img,i){
      var ov=ovs[i],ok=ov&&ov.vectorPaths&&ov.vectorPaths.length;
      img.style.opacity=ok?".08":".34";
    });
    drawProcedureVectors(svg);
    drawEnroute(svg,mapRoute,false);
    drawEnroute(svg,mapAltRoute,true);
  };

  var previousRefresh=v19RefreshProcedureOverlays;
  v19RefreshProcedureOverlays=async function(){
    await previousRefresh();
    await enrichVectors();
    renderMapOverlay();
  };

  mapSuggestRoute=async function(){
    syncMapPlanFromUI();await ensureMapData();
    if(!mapPlan.dep||!mapPlan.dest)return toast("Inserisci DEP e DEST nei campi sopra");
    await v19RefreshProcedureOverlays();
    var res=buildRouteFromGraph(mapPlan.dep,mapPlan.dest,mapPlan.sid,mapPlan.star);
    if(res.error)return toast(res.error);
    mapRoute=res.route;saveMapState();renderMapRoute();renderMapOverlay();mapCenterRoute("main");
    toast("Route v24 · SID/STAR dalla geometria vettoriale della plate");
    return true;
  };

  mapSuggestAlternate=async function(quiet){
    syncMapPlanFromUI();await ensureMapData();
    if(!mapPlan.dest||!mapPlan.altn){if(!quiet)toast("Inserisci DEST e ALTN");return false;}
    await v19RefreshProcedureOverlays();
    var res=buildRouteFromGraph(mapPlan.dest,mapPlan.altn,mapPlan.altSid,mapPlan.altStar);
    if(res.error){if(!quiet)toast(res.error);return false;}
    mapAltRoute=res.route;saveMapState();renderMapRoute();renderMapOverlay();
    if(!quiet){mapCenterRoute("alt");toast("ALTN v24 · procedure vettoriali dalla plate");}
    return true;
  };
})();
