
(function(){
  var procCache=new Map();

  function compact(s){return String(s||"").toUpperCase().replace(/[^A-Z0-9]/g,"");}
  function reEscape(s){return String(s||"").replace(/[.*+?^$()|[\]\\]/g,"\\$&");}
  function overlay(name,kind,airport){
    if(!name)return null;
    return (v19ProcOverlays||[]).find(function(o){
      return o.procName===name&&(!kind||o.kind===kind)&&(!airport||o.airportCode===airport);
    })||(v19ProcOverlays||[]).find(function(o){return o.procName===name;})||null;
  }
  function mul(a,b){
    return [
      a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],
      a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],
      a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]
    ];
  }
  function apply(m,x,y){return{x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]};}
  function mapPoint(t,p){return v19ApplySimilarity(t,p.x,p.y);}
  function inverseSim(t,p){
    var dx=p.x-t.tx,dy=p.y-t.ty,den=t.a*t.a+t.b*t.b;
    if(!Number.isFinite(den)||den<1e-10)return null;
    return{x:(t.a*dx+t.b*dy)/den,y:(-t.b*dx+t.a*dy)/den};
  }

  function parsePath(args,ctm,vp){
    if(!args||!args[0]||!args[1])return[];
    var OPS=pdfjsLib.OPS||{},ops=args[0],data=args[1],di=0,M=mul(vp.transform,ctm),paths=[],cur=null,current=null,start=null;
    function pt(x,y){return apply(M,Number(x)||0,Number(y)||0);}
    function ensure(){if(!cur){cur={cmds:[],closed:false};paths.push(cur);}}
    function move(x,y){var p=pt(x,y);cur={cmds:[{c:"M",p:p}],closed:false};paths.push(cur);current=p;start=p;}
    function line(x,y){ensure();var p=pt(x,y);cur.cmds.push({c:"L",p:p});current=p;if(!start)start=p;}
    function cubic(a,b,p){ensure();cur.cmds.push({c:"C",c1:a,c2:b,p:p});current=p;if(!start)start=p;}
    function close(){if(cur){cur.cmds.push({c:"Z"});cur.closed=true;if(start)current=start;}}
    for(var i=0;i<ops.length;i++){
      var op=ops[i];
      if(op===OPS.moveTo)move(data[di++],data[di++]);
      else if(op===OPS.lineTo)line(data[di++],data[di++]);
      else if(op===OPS.curveTo)cubic(pt(data[di++],data[di++]),pt(data[di++],data[di++]),pt(data[di++],data[di++]));
      else if(op===OPS.curveTo2){
        var c2=pt(data[di++],data[di++]),p2=pt(data[di++],data[di++]);cubic(current||c2,c2,p2);
      }else if(op===OPS.curveTo3){
        var c1=pt(data[di++],data[di++]),p3=pt(data[di++],data[di++]);cubic(c1,p3,p3);
      }else if(op===OPS.rectangle){
        var x=data[di++],y=data[di++],w=data[di++],h=data[di++];move(x,y);line(x+w,y);line(x+w,y+h);line(x,y+h);close();
      }else if(op===OPS.closePath)close();
    }
    return paths.filter(function(p){return p.cmds.length>=2;});
  }
  function flatten(path){
    var out=[],current=null,start=null;
    function push(p){out.push({x:p.x,y:p.y});current={x:p.x,y:p.y};}
    path.cmds.forEach(function(c){
      if(c.c==="M"){push(c.p);start={x:c.p.x,y:c.p.y};}
      else if(c.c==="L")push(c.p);
      else if(c.c==="C"){
        var p0=current||c.c1;
        for(var i=1;i<=12;i++){
          var t=i/12,u=1-t;
          push({
            x:u*u*u*p0.x+3*u*u*t*c.c1.x+3*u*t*t*c.c2.x+t*t*t*c.p.x,
            y:u*u*u*p0.y+3*u*u*t*c.c1.y+3*u*t*t*c.c2.y+t*t*t*c.p.y
          });
        }
      }else if(c.c==="Z"&&start)push(start);
    });
    return out;
  }
  function stats(path){
    var poly=flatten(path),len=0,minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(var i=0;i<poly.length;i++){
      var p=poly[i];minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);
      if(i)len+=Math.hypot(p.x-poly[i-1].x,p.y-poly[i-1].y);
    }
    return{poly:poly,len:len,minX:minX,minY:minY,maxX:maxX,maxY:maxY,w:maxX-minX,h:maxY-minY,cx:(minX+maxX)/2,cy:(minY+maxY)/2};
  }
  function pseg(p,a,b){
    var dx=b.x-a.x,dy=b.y-a.y,q=dx*dx+dy*dy;
    if(q<1e-9)return Math.hypot(p.x-a.x,p.y-a.y);
    var t=((p.x-a.x)*dx+(p.y-a.y)*dy)/q;t=Math.max(0,Math.min(1,t));
    return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy));
  }
  function pdist(p,poly){
    if(!poly||!poly.length)return Infinity;
    if(poly.length===1)return Math.hypot(p.x-poly[0].x,p.y-poly[0].y);
    var best=Infinity;for(var i=1;i<poly.length;i++)best=Math.min(best,pseg(p,poly[i-1],poly[i]));return best;
  }
  function ends(poly){return poly&&poly.length?[poly[0],poly[poly.length-1]]:[];}
  function edgeGap(a,b){
    var ea=ends(a.st.poly),eb=ends(b.st.poly),best=Infinity;
    for(var i=0;i<ea.length;i++)for(var j=0;j<eb.length;j++)best=Math.min(best,Math.hypot(ea[i].x-eb[j].x,ea[i].y-eb[j].y));
    return best;
  }

  function lineText(tc,vp){
    var items=[];
    (tc.items||[]).forEach(function(it){
      var raw=String(it&&it.str||"").trim();if(!raw||!it.transform)return;
      var tr;try{tr=pdfjsLib.Util.transform(vp.transform,it.transform);}catch(e){tr=it.transform;}
      items.push({raw:raw,up:raw.toUpperCase(),x:tr[4],y:tr[5],h:Math.max(1,Math.abs(tr[3]||it.height||6))});
    });
    var lines=[];
    items.forEach(function(it){
      var l=lines.find(function(x){return Math.abs(x.y-it.y)<4;});if(!l){l={y:it.y,parts:[]};lines.push(l);}l.parts.push(it);
    });
    lines.forEach(function(l){l.parts.sort(function(a,b){return a.x-b.x;});l.text=l.parts.map(function(p){return p.raw;}).join(" ").replace(/\s+/g," ").trim();l.up=l.text.toUpperCase();});
    lines.sort(function(a,b){return a.y-b.y;});
    return{items:items,lines:lines};
  }

  function procedureAlias(lines,procName){
    var pc=compact(procName),suffix=(pc.match(/(\d{1,2}[A-Z])$/)||[])[1]||"",best=null;
    var joined=lines.map(function(l){return String(l.up||"");}).join(" | ");
    var patterns=[
      /\b([A-Z][A-Z0-9]{2,8})\s+(\d{1,2}[A-Z])\s*\[\s*([A-Z0-9]+)\s*\]/g,
      /\b([A-Z][A-Z0-9]{2,8})\s+(\d{1,2}[A-Z])\s*[\[(]?\s*([A-Z0-9]{4,10})\s*[\])]?/g
    ];
    for(var p=0;p<patterns.length&&!best;p++){
      var re=patterns[p],m;
      while((m=re.exec(joined))){
        if(compact(m[3])===pc){best={longName:compact(m[1]),suffix:compact(m[2]),compact:compact(m[1]+m[2]),source:"title"};break;}
      }
    }
    if(!best){
      for(var i=0;i<lines.length;i++){
        var u=String(lines[i].up||""),c=compact(u);if(c.indexOf(pc)<0)continue;
        var before=u.slice(0,Math.max(0,u.indexOf(procName.toUpperCase())));
        var words=before.match(/\b[A-Z][A-Z0-9]{3,7}\b/g)||[];
        for(var w=words.length-1;w>=0;w--){
          var cand=compact(words[w]);
          if(cand.length>=4&&cand.length<=6&&!/^(RNAV|RWY|SID|STAR|CHART|ROUTING)$/.test(cand)){
            best={longName:cand,suffix:suffix,compact:compact(cand+suffix),source:"near-code"};break;
          }
        }
        if(best)break;
      }
    }
    return best||{longName:pc.replace(/\d{1,2}[A-Z]$/,""),suffix:suffix,compact:pc,source:"code"};
  }
  function allOccurrences(items,label,vp){
    var re=new RegExp("\\b"+reEscape(label)+"\\b","i"),arr=[];
    items.forEach(function(it){if(re.test(it.raw))arr.push({x:it.x,y:it.y,h:it.h,label:label});});
    var body=arr.filter(function(p){return p.y>vp.height*.16&&p.y<vp.height*.84&&p.x>vp.width*.04&&p.x<vp.width*.96;});
    return body.length?body:arr.filter(function(p){return p.y>vp.height*.1&&p.y<vp.height*.9;});
  }
  function findRoutingRow(lines,procName,alias,vp){
    var pc=compact(procName),ac=alias.compact,best=null,bestScore=-Infinity;
    for(var i=0;i<lines.length;i++){
      var center=lines[i],c=compact(center.text);
      if(c.indexOf(pc)<0&&c.indexOf(ac)<0)continue;
      var parts=[];
      for(var j=Math.max(0,i-1);j<=Math.min(lines.length-1,i+3);j++){
        if(Math.abs(lines[j].y-center.y)<55)parts.push(lines[j].text);
      }
      var merged=parts.join(" ").replace(/\s+/g," ").trim();
      var up=merged.toUpperCase(),mc=compact(merged),score=0;
      if(center.y>vp.height*.62)score+=100;
      if(/ROUTING|SID|STAR/.test(up))score+=25;
      score+=(merged.match(/[-–—>]/g)||[]).length*14;
      score+=(merged.match(/\(/g)||[]).length*4;
      if(mc===pc||mc===ac)score-=100;
      if(score>bestScore){
        bestScore=score;
        best={y:center.y,text:merged,up:up,parts:[]};
      }
    }
    return best;
  }
  function routeSequence(row,alias,procName,items,vp){
    if(!row)return[];
    var stops=new Set(["SID","STAR","RNAV","DEPARTURES","ARRIVALS","ROUTING","RWY","RUNWAY","MAX","MIN","TURN","TRACK","COURSE","CLIMB","ALT","TRANS","TRANSITION","JEPPESEN","ITALY","FL","FOLLOW","LEFT","RIGHT","DIRECT","THEN","INTERCEPT"]);
    var tokens=String(row.up||"").match(/\b[A-Z][A-Z0-9]{2,7}\b/g)||[];
    var out=[],pc=compact(procName),ac=alias.compact;
    tokens.forEach(function(tok){
      var c=compact(tok);
      if(c===pc||c===ac||c===compact(alias.longName)||stops.has(c))return;
      if(/^K\d+$/.test(c)||/^FL\d+$/.test(c)||/^M\d+$/.test(c)||/^\d/.test(c))return;
      if(c.length<3||c.length>6)return;
      var onPlate=allOccurrences(items,c,vp).length>0;
      var onEnr=!!(mapGraph&&mapGraph.points&&mapGraph.points.has(c));
      if(!onPlate&&!onEnr)return;
      if(!out.length||out[out.length-1]!==c)out.push(c);
    });
    return out;
  }
  function collectGraphics(opList,vp){
    var OPS=pdfjsLib.OPS||{},ctm=[1,0,0,1,0,0],stack=[],lw=1,pending=[],all=[];
    function flush(stroked){pending.forEach(function(p){var st=stats(p);if(st.poly.length>=2)all.push({path:p,st:st,lineWidth:lw,stroked:stroked});});pending=[];}
    for(var i=0;i<opList.fnArray.length;i++){
      var fn=opList.fnArray[i],args=opList.argsArray[i]||[];
      if(fn===OPS.save)stack.push({ctm:ctm.slice(),lw:lw});
      else if(fn===OPS.restore){var s=stack.pop();if(s){ctm=s.ctm;lw=s.lw;}}
      else if(fn===OPS.transform)ctm=mul(ctm,args);
      else if(fn===OPS.setLineWidth)lw=Math.abs(Number(args[0])||1);
      else if(fn===OPS.constructPath)pending=pending.concat(parsePath(args,ctm,vp));
      else if(fn===OPS.stroke||fn===OPS.closeStroke||fn===OPS.fillStroke||fn===OPS.eoFillStroke||fn===OPS.closeFillStroke||fn===OPS.closeEOFillStroke)flush(true);
      else if(fn===OPS.fill||fn===OPS.eoFill||fn===OPS.endPath)flush(false);
    }
    flush(false);return all;
  }
  function symbolPoint(label,items,graphics,vp){
    var occ=allOccurrences(items,label,vp);if(!occ.length)return null,best=null,bestScore=Infinity;
    occ.forEach(function(o){
      graphics.forEach(function(g){
        var s=g.st;if(s.w<3||s.h<3||s.w>48||s.h>48||s.len<8||s.len>220)return;
        var d=Math.hypot(s.cx-o.x,s.cy-o.y);if(d>60||d<4)return;
        var compactness=Math.abs(s.w-s.h)/Math.max(s.w,s.h),score=d+(g.path.closed?-8:4)+compactness*8+Math.max(0,s.w-30)*.8;
        if(score<bestScore){bestScore=score;best={x:s.cx,y:s.cy,label:label,fromSymbol:true};}
      });
    });
    if(best)return best;
    occ.sort(function(a,b){return Math.hypot(a.x-vp.width/2,a.y-vp.height/2)-Math.hypot(b.x-vp.width/2,b.y-vp.height/2);});
    return{x:occ[0].x,y:occ[0].y,label:label,fromSymbol:false};
  }
  function fitRobust(pairs){
    if(!pairs||pairs.length<2)return null;if(pairs.length===2)return v19SolveSimilarity(pairs);
    var threshold=Math.max(18,(mapData&&mapData.meta&&mapData.meta.chart?mapData.meta.chart.width:1800)*.014),best=null;
    for(var i=0;i<pairs.length;i++)for(var j=i+1;j<pairs.length;j++){
      var t=v19SolveSimilarity([pairs[i],pairs[j]]);if(!t)continue;var inliers=[],err=0;
      pairs.forEach(function(p){var q=v19ApplySimilarity(t,p.px,p.py),d=Math.hypot(q.x-p.mx,q.y-p.my);if(d<=threshold){inliers.push(p);err+=d;}});
      if(inliers.length<2)continue;var score=inliers.length*1000-err;if(!best||score>best.score)best={score:score,inliers:inliers,t:t};
    }
    return best?(v19SolveSimilarity(best.inliers)||best.t):null;
  }
  function svgPath(path,t){
    var d="";
    path.cmds.forEach(function(c){
      if(c.c==="M"){var p=mapPoint(t,c.p);d+="M "+p.x.toFixed(2)+" "+p.y.toFixed(2)+" ";}
      else if(c.c==="L"){var p1=mapPoint(t,c.p);d+="L "+p1.x.toFixed(2)+" "+p1.y.toFixed(2)+" ";}
      else if(c.c==="C"){var a=mapPoint(t,c.c1),b=mapPoint(t,c.c2),p2=mapPoint(t,c.p);d+="C "+a.x.toFixed(2)+" "+a.y.toFixed(2)+" "+b.x.toFixed(2)+" "+b.y.toFixed(2)+" "+p2.x.toFixed(2)+" "+p2.y.toFixed(2)+" ";}
    });
    return d.trim();
  }
  function routeCandidates(graphics,vp){
    return graphics.filter(function(g){
      var s=g.st;if(!g.stroked||g.path.closed||g.lineWidth<.18||g.lineWidth>4.5)return false;
      if(s.len<10||s.len>Math.hypot(vp.width,vp.height)*.62)return false;
      if(s.maxX<vp.width*.035||s.minX>vp.width*.965||s.maxY<vp.height*.15||s.minY>vp.height*.86)return false;
      if(s.w<4&&s.h<4)return false;if(s.w>vp.width*.72&&s.h<4)return false;if(s.h>vp.height*.72&&s.w<4)return false;return true;
    });
  }
  function chainBetween(a,b,cands){
    var anchorTol=Math.max(13,Math.min(26,Math.hypot(b.x-a.x,b.y-a.y)*.12)),gapTol=10,starts=[],ends=[];
    cands.forEach(function(c,i){var da=pdist(a,c.st.poly),db=pdist(b,c.st.poly);if(da<=anchorTol)starts.push({i:i,d:da});if(db<=anchorTol)ends.push({i:i,d:db});});
    if(!starts.length||!ends.length)return[];
    var endSet=new Set(ends.map(function(x){return x.i;})),dist=new Map(),prev=new Map(),q=[],target=null;
    starts.sort(function(x,y){return x.d-y.d;}).slice(0,4).forEach(function(s){dist.set(s.i,s.d);q.push({i:s.i,cost:s.d});});
    while(q.length){
      q.sort(function(x,y){return x.cost-y.cost;});var cur=q.shift();if(cur.cost!==dist.get(cur.i))continue;if(endSet.has(cur.i)){target=cur.i;break;}
      for(var j=0;j<cands.length;j++){
        if(j===cur.i)continue;var gap=edgeGap(cands[cur.i],cands[j]);if(gap>gapTol)continue;
        var nd=cur.cost+cands[j].st.len+gap*5;if(nd<(dist.get(j)==null?Infinity:dist.get(j))){dist.set(j,nd);prev.set(j,cur.i);q.push({i:j,cost:nd});}
      }
    }
    if(target==null){
      var direct=null,score=Infinity;cands.forEach(function(c,i){var x=pdist(a,c.st.poly)+pdist(b,c.st.poly);if(x<score&&x<=anchorTol*2){score=x;direct=i;}});
      return direct==null?[]:[direct];
    }
    var out=[target],cur=target;while(prev.has(cur)){cur=prev.get(cur);out.unshift(cur);}return out;
  }

  async function buildProcedure(chart,ov){
    var key=chart.id+"|"+ov.procName+"|"+ov.kind;
    if(procCache.has(key))return procCache.get(key);

    try{
      var pdf=await getPDF(chart.docId),
          pg=await pdf.getPage(chart.page),
          vp=pg.getViewport({scale:1}),
          tc=await pg.getTextContent(),
          txt=lineText(tc,vp),
          op=await pg.getOperatorList(),
          graphics=collectGraphics(op,vp);

      var alias=procedureAlias(txt.lines,ov.procName),
          row=findRoutingRow(txt.lines,ov.procName,alias,vp),
          sequence=routeSequence(row,alias,ov.procName,txt.items,vp);

      // Preserve the order already extracted for this selected procedure if the ROUTING row
      // is not text-readable on this particular PDF.
      if(!sequence.length)sequence=(ov.routeFixes||[]).map(compact).filter(Boolean);

      var seenSeq=new Set();
      sequence=sequence.map(compact).filter(function(x){
        if(!x||seenSeq.has(x))return false;
        seenSeq.add(x);return true;
      });

      if(!sequence.length){
        var empty={sequence:[],paths:[],points:[],transform:null,fallbackD:""};
        procCache.set(key,empty);
        return empty;
      }

      // Positions on the procedure PDF for ONLY the selected SID/STAR fixes.
      var pageAnchors=new Map();
      sequence.forEach(function(label){
        var known=(ov.points||[]).find(function(p){
          return compact(p&&p.label)===label&&Number.isFinite(p.px)&&Number.isFinite(p.py);
        });
        if(known){
          pageAnchors.set(label,{x:known.px,y:known.py,label:label,fromPlate:true});
          return;
        }
        var p=symbolPoint(label,txt.items,graphics,vp);
        if(p)pageAnchors.set(label,p);
      });

      // IMPORTANT: use every trustworthy georeferenced anchor available on the plate only
      // to solve scale/rotation/position. These anchors do NOT decide which procedure is drawn.
      var transformPairs=[];
      (ov.points||[]).forEach(function(p){
        if(!p||!Number.isFinite(p.px)||!Number.isFinite(p.py)||!Number.isFinite(p.x)||!Number.isFinite(p.y))return;
        transformPairs.push({px:p.px,py:p.py,mx:p.x,my:p.y,label:compact(p.label)});
      });

      // Supplement with selected procedure fixes that are also known ENR nodes.
      sequence.forEach(function(label){
        var pp=pageAnchors.get(label);
        if(!pp)return;
        var me=mapGraph&&mapGraph.points?mapGraph.points.get(label):null;
        if(!me||!Number.isFinite(me.x)||!Number.isFinite(me.y))return;
        if(!transformPairs.some(function(a){return a.label===label;})){
          transformPairs.push({px:pp.x,py:pp.y,mx:me.x,my:me.y,label:label});
        }
      });

      var t=fitRobust(transformPairs);
      if(!t&&transformPairs.length>=2)t=v19SolveSimilarity(transformPairs.slice(0,2));

      var scale=t?Math.hypot(t.a,t.b):NaN;
      if(t&&(!Number.isFinite(scale)||scale<.05||scale>20))t=null;

      var points=[];
      sequence.forEach(function(label){
        var mp=null,pp=pageAnchors.get(label);

        // ENR coordinate wins at common airway nodes.
        var me=mapGraph&&mapGraph.points?mapGraph.points.get(label):null;
        if(me&&Number.isFinite(me.x)&&Number.isFinite(me.y)){
          mp={x:me.x,y:me.y};
        }else if(t&&pp){
          mp=mapPoint(t,pp);
        }else{
          // Fallback to the already georeferenced point produced by v19.
          var old=(ov.points||[]).find(function(p){return compact(p&&p.label)===label&&Number.isFinite(p.x)&&Number.isFinite(p.y);});
          if(old)mp={x:old.x,y:old.y};
        }

        if(!mp)return;
        var geo=inverseMapXY(mp.x,mp.y);
        points.push({
          label:label,x:mp.x,y:mp.y,lat:geo.lat,lon:geo.lon,
          estimated:!(me&&Number.isFinite(me.x)&&Number.isFinite(me.y))
        });
      });

      // Extract vector strokes only between consecutive fixes of THIS selected procedure.
      var paths=[];
      if(t&&pageAnchors.size>=2){
        var ordered=[];
        sequence.forEach(function(label){
          var p=pageAnchors.get(label);
          if(p)ordered.push({label:label,x:p.x,y:p.y});
        });

        var apt=airportEntity(ov.airportCode),
            airportPage=apt?inverseSim(t,{x:apt.x,y:apt.y}):null;
        if(airportPage&&(airportPage.x<-vp.width*.25||airportPage.x>vp.width*1.25||airportPage.y<-vp.height*.25||airportPage.y>vp.height*1.25))airportPage=null;

        if(ov.kind==="SID"&&airportPage)ordered.unshift({label:ov.airportCode,x:airportPage.x,y:airportPage.y,airport:true});
        if(ov.kind==="STAR"&&airportPage)ordered.push({label:ov.airportCode,x:airportPage.x,y:airportPage.y,airport:true});

        var cands=routeCandidates(graphics,vp),selected=new Set();
        for(var i=0;i<ordered.length-1;i++){
          chainBetween(ordered[i],ordered[i+1],cands).forEach(function(ix){selected.add(ix);});
        }
        paths=Array.from(selected).map(function(ix){
          return{d:svgPath(cands[ix].path,t),width:cands[ix].lineWidth};
        }).filter(function(x){return x.d.length>4;});
      }

      // Guaranteed visual fallback: only the selected SID/STAR fix sequence.
      var fallbackNodes=points.filter(function(p){return Number.isFinite(p.x)&&Number.isFinite(p.y);});
      var fallbackD="";
      if(fallbackNodes.length>=2){
        fallbackD="M "+fallbackNodes[0].x+" "+fallbackNodes[0].y;
        for(var f=1;f<fallbackNodes.length;f++)fallbackD+=" L "+fallbackNodes[f].x+" "+fallbackNodes[f].y;
      }

      var out={
        sequence:sequence,
        paths:paths,
        points:points,
        transform:t,
        fallbackD:fallbackD,
        row:row?row.text:"",
        alias:alias
      };
      procCache.set(key,out);
      return out;
    }catch(e){
      console.warn("v28 procedure extraction",ov&&ov.procName,e);
      var fail={sequence:[],paths:[],points:[],transform:null,fallbackD:""};
      procCache.set(key,fail);
      return fail;
    }
  }

  async function refreshExact(){
    var ovs=(v19ProcOverlays||[]).slice(),newPoints=[];
    for(var i=0;i<ovs.length;i++){
      var ov=ovs[i],chart=charts.find(function(c){return c.id===ov.chartId;});if(!chart){ov.v25={sequence:[],paths:[],points:[],transform:null};continue;}
      ov.v25=await buildProcedure(chart,ov);
      (ov.v25.points||[]).forEach(function(p){if(!newPoints.some(function(x){return x.label===p.label&&x.procName===ov.procName;}))newPoints.push({id:"v25-"+ov.procName+"-"+p.label,type:"proc-point",label:p.label,name:ov.kind+" "+ov.procName,x:p.x,y:p.y,lat:p.lat,lon:p.lon,procName:ov.procName,procKind:ov.kind,estimated:true});});
    }
    v19ProcPoints=newPoints;
  }
  function isAirwayNode(label){
    label=compact(label);
    if(!label||!mapGraph||!mapGraph.points.has(label))return false;
    var edges=mapGraph.graph&&mapGraph.graph.get(label);
    return !!(edges&&edges.length);
  }

  function transitionFor(procName,kind,airport){
    var ov=overlay(procName,kind,airport);
    if(!ov||!mapGraph)return null;

    var data=ov.v25||{};
    var seq=(data.sequence||[]).map(compact).filter(Boolean);

    // Fallbacks preserve the order already supplied by the selected plate.
    if(!seq.length)seq=(ov.routeFixes||[]).map(compact).filter(Boolean);
    if(!seq.length&&data.points){
      seq=data.points.map(function(p){return compact(p&&p.label);}).filter(Boolean);
    }

    var seen=new Set();
    seq=seq.filter(function(x){
      if(!x||seen.has(x))return false;
      seen.add(x);return true;
    });

    if(kind==="SID"){
      // Last published SID point that is also connected to an airway.
      for(var i=seq.length-1;i>=0;i--){
        if(isAirwayNode(seq[i]))return {label:seq[i],source:"last-common-sid",index:i,sequence:seq};
      }
    }else{
      // First published STAR point that is also connected to an airway.
      for(var j=0;j<seq.length;j++){
        if(isAirwayNode(seq[j]))return {label:seq[j],source:"first-common-star",index:j,sequence:seq};
      }
    }
    return null;
  }

  function nearestGraphToAirport(airport,maxNm){
    if(!airport||!mapGraph)return null;var A=normalizeEntity(airport),best=null,bd=maxNm;for(const p of mapGraph.points.values()){var d=nmBetween(A,normalizeEntity(p));if(Number.isFinite(d)&&d<bd){bd=d;best=p.label;}}return best;
  }
  function shortest(start,end){
    if(!mapGraph||!mapGraph.points.has(start)||!mapGraph.points.has(end))return null;
    var q=[{node:start,awy:"",cost:0,key:start+"|"}],dist=new Map([[start+"|",0]]),prev=new Map(),best=null;
    while(q.length){
      q.sort(function(a,b){return a.cost-b.cost;});var cur=q.shift();if(cur.cost!==dist.get(cur.key))continue;if(cur.node===end){best=cur;break;}
      var edges=mapGraph.graph.get(cur.node)||[];
      for(var i=0;i<edges.length;i++){var e=edges[i],awy=e.airway||"",change=(cur.awy&&awy&&cur.awy!==awy)?12:0,nc=cur.cost+(e.d||0)+change,key=e.to+"|"+awy;if(nc<(dist.get(key)==null?Infinity:dist.get(key))){dist.set(key,nc);prev.set(key,{from:cur.key,node:cur.node,edge:e});q.push({node:e.to,awy:awy,cost:nc,key:key});}}
    }
    if(!best)return null;var nodes=[best.node],edges=[],key=best.key;while(!(key.startsWith(start+"|")&&nodes[0]===start)){var pr=prev.get(key);if(!pr)break;edges.unshift(pr.edge);nodes.unshift(pr.node);key=pr.from;}return nodes[0]===start?{nodes:nodes,edges:edges}:null;
  }
  function routeNode(label,edge){var n=routeRef(label,"point");if(!n)return null;n.routeRole="enroute";if(edge){n.via=edge.airway||"";n.minFL=edge.minFL||null;}return n;}
  function procRouteNode(procName,kind,airport,label){
    label=compact(label);
    var ov=overlay(procName,kind,airport),data=ov&&ov.v25?ov.v25:null,p=null;

    if(data&&data.points)p=data.points.find(function(x){return compact(x&&x.label)===label;});
    if(!p&&ov&&ov.points)p=ov.points.find(function(x){return compact(x&&x.label)===label;});

    var enr=mapGraph&&mapGraph.points?mapGraph.points.get(label):null;
    if(enr&&Number.isFinite(enr.x)&&Number.isFinite(enr.y)){
      var n=routeRef(label,"point")||{label:label,type:"point",x:enr.x,y:enr.y};
      n.procName=procName;n.terminalPhase=kind;n.via=procName;n.routeRole=kind.toLowerCase()+"-fix";
      return n;
    }

    if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))return null;
    return {
      label:label,type:"proc-point",
      lat:p.lat,lon:p.lon,x:p.x,y:p.y,
      name:kind+" "+procName,procName:procName,
      terminalPhase:kind,via:procName,
      routeRole:kind.toLowerCase()+"-fix",
      estimated:!!p.estimated
    };
  }

  function procedureLegNodes(procName,kind,airport,joinLabel){
    if(!procName)return[];
    var ov=overlay(procName,kind,airport),data=ov&&ov.v25?ov.v25:null;
    var seq=(data&&data.sequence&&data.sequence.length?data.sequence:(ov&&ov.routeFixes||[])).map(compact).filter(Boolean);
    var seen=new Set();seq=seq.filter(function(x){if(seen.has(x))return false;seen.add(x);return true;});
    if(!seq.length)return[];

    var join=compact(joinLabel),idx=seq.indexOf(join),use=[];
    if(kind==="SID"){
      use=idx>=0?seq.slice(0,idx+1):seq.slice();
    }else{
      use=idx>=0?seq.slice(idx):seq.slice();
    }
    return use.map(function(label){return procRouteNode(procName,kind,airport,label);}).filter(Boolean);
  }

  function pushUniqueRoute(out,node){
    if(!node)return;
    var prev=out[out.length-1];
    if(prev&&prev.label===node.label){
      // Prefer procedure metadata at the SID/STAR boundary.
      if(node.terminalPhase)out[out.length-1]=node;
      return;
    }
    out.push(node);
  }

  buildRouteFromGraph=function(depCode,destCode,startProc,endProc){
    var dep=airportEntity(depCode),dest=airportEntity(destCode);
    if(!dep||!dest)return{error:(!dep?depCode:destCode)+" non è disponibile come aeroporto sulla carta ENR"};

    var sidTransition=startProc?transitionFor(startProc,"SID",depCode):null;
    var starTransition=endProc?transitionFor(endProc,"STAR",destCode):null;
    var sf=sidTransition?sidTransition.label:nearestGraphToAirport(dep,60);
    var ef=starTransition?starTransition.label:nearestGraphToAirport(dest,60);

    if(startProc&&!sidTransition)return{error:"SID "+startProc+": nessun punto della SID è anche un nodo di aerovia ENR"};
    if(endProc&&!starTransition)return{error:"STAR "+endProc+": nessun punto della STAR è anche un nodo di aerovia ENR"};
    if(!sf||!ef)return{error:"Non trovo ingresso/uscita validi per la rete ATS"};

    var er=shortest(sf,ef);
    if(!er)return{error:"Nessuna connessione ATS ricostruibile tra "+sf+" e "+ef};

    var route=[];
    var depNode=routeRef(depCode,"airport");
    if(depNode){depNode.routeRole="departure-airport";pushUniqueRoute(route,depNode);}

    // SID fixes in published order, through the last common airway node.
    procedureLegNodes(startProc,"SID",depCode,sf).forEach(function(n){pushUniqueRoute(route,n);});

    // ENR path. Skip boundary nodes already supplied by SID/STAR.
    for(var i=0;i<er.nodes.length;i++){
      var lab=er.nodes[i];
      if(route.length&&route[route.length-1].label===lab)continue;
      if(endProc&&lab===ef&&i===er.nodes.length-1)continue;
      pushUniqueRoute(route,routeNode(lab,i>0?er.edges[i-1]:null));
    }

    // STAR fixes from the first common airway node to the terminal end.
    procedureLegNodes(endProc,"STAR",destCode,ef).forEach(function(n){pushUniqueRoute(route,n);});

    var destNode=routeRef(destCode,"airport");
    if(destNode){destNode.routeRole="destination-airport";pushUniqueRoute(route,destNode);}

    return{
      route:route,
      meta:{
        sidJoin:sf,
        starJoin:ef,
        sidFixes:procedureLegNodes(startProc,"SID",depCode,sf).map(function(n){return n.label;}),
        starFixes:procedureLegNodes(endProc,"STAR",destCode,ef).map(function(n){return n.label;})
      }
    };
  };
  function add(svg,tag,attrs,cls){var el=document.createElementNS("http://www.w3.org/2000/svg",tag);if(cls)el.setAttribute("class",cls);Object.keys(attrs||{}).forEach(function(k){el.setAttribute(k,attrs[k]);});svg.appendChild(el);return el;}
  function linePath(route){var nodes=(route||[]).filter(function(n){return n&&n.type!=="airport"&&Number.isFinite(n.x)&&Number.isFinite(n.y);});if(nodes.length<2)return"";var d="M "+nodes[0].x+" "+nodes[0].y;for(var i=1;i<nodes.length;i++)d+=" L "+nodes[i].x+" "+nodes[i].y;return d;}
  function drawEnroute(svg,route,isAlt){var d=linePath(route);if(!d)return;add(svg,"path",{d:d},isAlt?"v25-alt-casing":"v25-main-casing");add(svg,"path",{d:d},isAlt?"v25-alt":"v25-main");}
  function drawProcedures(svg){
    var main=new Set([mapPlan.sid,mapPlan.star].filter(Boolean));
    var alt=new Set([mapPlan.altSid,mapPlan.altStar].filter(Boolean));

    (v19ProcOverlays||[]).forEach(function(ov){
      var isMain=main.has(ov.procName),isAlt=alt.has(ov.procName);
      if(!isMain&&!isAlt)return;

      var v=ov.v25;
      if(!v)return;
      var cls=isAlt&&!isMain?"v25-proc-alt":"v25-proc-main";

      if(v.paths&&v.paths.length){
        v.paths.forEach(function(p){add(svg,"path",{d:p.d},cls);});
      }else if(v.fallbackD){
        add(svg,"path",{d:v.fallbackD},cls+" v28-proc-fallback");
      }
    });
  }

  var oldRender=renderMapOverlay;
  renderMapOverlay=function(){
    oldRender();var svg=document.getElementById("mapOverlay");if(!svg)return;
    svg.querySelectorAll(".route-line,.alt-route-line,.route-halo,.alt-route-halo,.proc-fix,.proc-fix-label,.proc-transition-ring,.route-connector,.v22-casing,.v22-main,.v22-alt-casing,.v22-alt,.v23-main-casing,.v23-main,.v23-alt-casing,.v23-alt,.v23-node,.v23-airport,.v23-label,.v24-main-casing,.v24-main,.v24-alt-casing,.v24-alt,.v24-proc-main,.v24-proc-alt,.v24-proc-node,.v24-proc-label,.v25-main-casing,.v25-main,.v25-alt-casing,.v25-alt,.v25-proc-main,.v25-proc-alt").forEach(function(n){n.remove();});
    svg.querySelectorAll("image.proc-plate-layer").forEach(function(n){n.style.opacity="0";});drawProcedures(svg);drawEnroute(svg,mapRoute,false);drawEnroute(svg,mapAltRoute,true);
  };
  var prevRefresh=v19RefreshProcedureOverlays;
  v19RefreshProcedureOverlays=async function(){await prevRefresh();await refreshExact();renderMapOverlay();};
  mapSuggestRoute=async function(){
    syncMapPlanFromUI();await ensureMapData();if(!mapPlan.dep||!mapPlan.dest)return toast("Inserisci DEP e DEST nei campi sopra");
    await v19RefreshProcedureOverlays();var res=buildRouteFromGraph(mapPlan.dep,mapPlan.dest,mapPlan.sid,mapPlan.star);if(res.error)return toast(res.error);
    mapRoute=res.route;saveMapState();renderMapRoute();renderMapOverlay();mapCenterRoute("main");toast("Route v28 · SID/STAR visibili + fix procedure nel NAVLOG");return true;
  };
  mapSuggestAlternate=async function(quiet){
    syncMapPlanFromUI();await ensureMapData();if(!mapPlan.dest||!mapPlan.altn){if(!quiet)toast("Inserisci DEST e ALTN");return false;}
    await v19RefreshProcedureOverlays();var res=buildRouteFromGraph(mapPlan.dest,mapPlan.altn,mapPlan.altSid,mapPlan.altStar);if(res.error){if(!quiet)toast(res.error);return false;}
    mapAltRoute=res.route;saveMapState();renderMapRoute();renderMapOverlay();if(!quiet){mapCenterRoute("alt");toast("ALTN v28 · fix SID/STAR inclusi nel NAVLOG");}return true;
  };
})();
