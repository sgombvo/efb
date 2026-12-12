
(function(){
  var cache=new Map(),layoutCache=new Map();

  async function layout(chart){
    if(layoutCache.has(chart.id))return layoutCache.get(chart.id);
    try{
      var pdf=await getPDF(chart.docId),pg=await pdf.getPage(chart.page),vp=pg.getViewport({scale:1}),tc=await pg.getTextContent(),items=[];
      (tc.items||[]).forEach(function(it){
        var raw=String(it&&it.str||"").trim();if(!raw||!it.transform)return;
        var tr;try{tr=pdfjsLib.Util.transform(vp.transform,it.transform);}catch(e){tr=it.transform;}
        items.push({text:raw,up:raw.toUpperCase(),x:tr[4],y:tr[5]});
      });

      var lines=[];
      items.forEach(function(it){
        var l=lines.find(function(x){return Math.abs(x.y-it.y)<4;});
        if(!l){l={y:it.y,items:[]};lines.push(l);}
        l.items.push(it);
      });
      lines.forEach(function(l){
        l.items.sort(function(a,b){return a.x-b.x;});
        l.text=l.items.map(function(x){return x.text;}).join(" ").replace(/\s+/g," ").trim();
        l.up=l.text.toUpperCase();
      });
      lines.sort(function(a,b){return a.y-b.y;});
      var out={items:items,lines:lines};layoutCache.set(chart.id,out);return out;
    }catch(e){return {items:[],lines:[]};}
  }

  function findElevation(lines){
    var pats=[
      /\b(?:AERODROME|AD|ARP)\s+ELEV(?:ATION)?\b[^0-9]{0,30}(\d{1,5})\s*(?:FT|FEET)?\b/i,
      /\bELEV(?:ATION)?\s*[:\-]?\s*(\d{1,5})\s*(?:FT|FEET)\b/i,
      /\bAD\s+ELEV\s+(\d{1,5})\b/i
    ];
    for(var i=0;i<lines.length;i++){
      if(/THR|TDZ|OBST/.test(lines[i].up))continue;
      for(var p=0;p<pats.length;p++){var m=lines[i].up.match(pats[p]);if(m)return m[1]+" ft";}
    }
    return "—";
  }

  function normalizeService(s){
    var u=String(s||"").toUpperCase();
    var map={TOWER:"TWR",GROUND:"GND",APPROACH:"APP",INFORMATION:"INFO",DELIVERY:"DEL",DEPARTURE:"DEP",CONTROL:"ACC"};
    return map[u]||u;
  }

  function serviceRank(label){
    var order={ATIS:10,DEL:20,GND:30,TWR:40,AFIS:45,APP:50,DEP:60,RADAR:70,ACC:80,FIS:90,INFO:100};
    return order[label]||200;
  }

  function findFrequencies(lines){
    var services="ATIS|TWR|TOWER|GND|GROUND|APP|APPROACH|AFIS|INFO|INFORMATION|DEL|DELIVERY|DEP|DEPARTURE|RADAR|ACC|CONTROL|FIS";
    var before=new RegExp("\\b("+services+")\\b[^0-9]{0,55}((?:11[89]|12\\d|13[0-6])\\.\\d{2,3})\\b","g");
    var after=new RegExp("\\b((?:11[89]|12\\d|13[0-6])\\.\\d{2,3})\\b[^A-Z0-9]{0,35}\\b("+services+")\\b","g");
    var out=[],seen=new Set();

    lines.forEach(function(l){
      var m;
      while((m=before.exec(l.up))){
        var label=normalizeService(m[1]),freq=m[2],key=label+" "+freq;
        if(!seen.has(key)){seen.add(key);out.push({label:label,freq:freq});}
      }
      before.lastIndex=0;
      while((m=after.exec(l.up))){
        var label2=normalizeService(m[2]),freq2=m[1],key2=label2+" "+freq2;
        if(!seen.has(key2)){seen.add(key2);out.push({label:label2,freq:freq2});}
      }
      after.lastIndex=0;
    });

    out.sort(function(a,b){
      var ra=serviceRank(a.label),rb=serviceRank(b.label);
      if(ra!==rb)return ra-rb;
      return parseFloat(a.freq)-parseFloat(b.freq);
    });
    return out.slice(0,18);
  }

  function nearestNumber(items,x,maxDx){
    var best=null,bd=Infinity;
    items.forEach(function(it){
      var m=it.up.match(/^\d{3,5}$/);if(!m)return;
      var d=Math.abs(it.x-x);
      if(d<bd){bd=d;best=m[0];}
    });
    return bd<=maxDx?best:null;
  }

  function findDeclared(layoutObj){
    var lines=layoutObj.lines,byRwy=new Map();

    for(var i=0;i<lines.length;i++){
      var h=lines[i];
      if(!(h.up.includes("TORA")&&h.up.includes("TODA")&&h.up.includes("LDA")))continue;

      var cols={};
      ["TORA","TODA","ASDA","LDA"].forEach(function(key){
        var token=h.items.find(function(it){return it.up.indexOf(key)>=0;});
        if(token)cols[key]=token.x;
      });

      var xs=Object.keys(cols).map(function(k){return cols[k];}).sort(function(a,b){return a-b;});
      var maxDx=110;
      if(xs.length>1){
        var minGap=Infinity;
        for(var g=1;g<xs.length;g++)minGap=Math.min(minGap,xs[g]-xs[g-1]);
        if(Number.isFinite(minGap))maxDx=Math.max(30,minGap*.48);
      }

      for(var j=i+1;j<Math.min(lines.length,i+30);j++){
        var l=lines[j];
        if(j>i+2&&l.up.includes("TORA")&&l.up.includes("TODA"))break;
        var rm=l.up.match(/(?:^|\s)(?:RWY\s*)?(\d{2}[LCR]?)(?:\s|$)/);if(!rm)continue;

        var row={
          rwy:rm[1],
          tora:cols.TORA!=null?nearestNumber(l.items,cols.TORA,maxDx):null,
          toda:cols.TODA!=null?nearestNumber(l.items,cols.TODA,maxDx):null,
          asda:cols.ASDA!=null?nearestNumber(l.items,cols.ASDA,maxDx):null,
          lda:cols.LDA!=null?nearestNumber(l.items,cols.LDA,maxDx):null
        };
        if(row.tora||row.toda||row.lda){
          var old=byRwy.get(row.rwy)||{rwy:row.rwy,tora:null,toda:null,asda:null,lda:null};
          old.tora=old.tora||row.tora;old.toda=old.toda||row.toda;old.asda=old.asda||row.asda;old.lda=old.lda||row.lda;
          byRwy.set(row.rwy,old);
        }
      }
    }

    lines.forEach(function(l){
      var rm=l.up.match(/(?:RWY\s*)?(\d{2}[LCR]?)\b/);if(!rm)return;
      var tora=(l.up.match(/\bTORA\b[^0-9]{0,18}(\d{3,5})/)||[])[1];
      var toda=(l.up.match(/\bTODA\b[^0-9]{0,18}(\d{3,5})/)||[])[1];
      var asda=(l.up.match(/\bASDA\b[^0-9]{0,18}(\d{3,5})/)||[])[1];
      var lda=(l.up.match(/\bLDA\b[^0-9]{0,18}(\d{3,5})/)||[])[1];
      if(!(tora||toda||lda))return;

      var old=byRwy.get(rm[1])||{rwy:rm[1],tora:null,toda:null,asda:null,lda:null};
      old.tora=old.tora||tora;old.toda=old.toda||toda;old.asda=old.asda||asda;old.lda=old.lda||lda;
      byRwy.set(rm[1],old);
    });

    return Array.from(byRwy.values());
  }

  function addRunwayDim(map,key,length,width,source){
    if(!key||!length)return;
    var parts=String(key).toUpperCase().replace(/\s+/g,"").split("/");
    parts.forEach(function(rwy){
      if(!/^\d{2}[LCR]?$/.test(rwy))return;
      var old=map.get(rwy);
      if(!old||(+length)>(+old.length||0))map.set(rwy,{rwy:rwy,length:String(length),width:width?String(width):null,source:source||"plate"});
    });
  }

  function findRunwayDimensions(layoutObj){
    var lines=layoutObj.lines,byRwy=new Map();

    for(var i=0;i<lines.length;i++){
      var l=lines[i],u=l.up;
      var direct=u.match(/(?:RWY\s*)?(\d{2}[LCR]?(?:\s*\/\s*\d{2}[LCR]?)?)[^0-9]{0,35}(\d{3,5})\s*[X×]\s*(\d{2,3})\s*(?:M|METRES|METERS)?\b/);
      if(direct)addRunwayDim(byRwy,direct[1],direct[2],direct[3],"same-line");

      var reverse=u.match(/\b(\d{3,5})\s*[X×]\s*(\d{2,3})\s*(?:M|METRES|METERS)?\b[^A-Z0-9]{0,35}(?:RWY\s*)?(\d{2}[LCR]?(?:\s*\/\s*\d{2}[LCR]?)?)/);
      if(reverse)addRunwayDim(byRwy,reverse[3],reverse[1],reverse[2],"same-line");

      var dims=u.match(/\b(\d{3,5})\s*[X×]\s*(\d{2,3})\s*(?:M|METRES|METERS)?\b/);
      if(dims){
        var context=[lines[i-2],lines[i-1],l,lines[i+1],lines[i+2]].filter(Boolean).map(function(x){return x.up;}).join(" ");
        var rwys=context.match(/(?:RWY\s*)?(\d{2}[LCR]?(?:\s*\/\s*\d{2}[LCR]?)?)/g)||[];
        if(rwys.length){
          var key=rwys[0].replace(/^RWY\s*/,"").replace(/\s+/g,"");
          addRunwayDim(byRwy,key,dims[1],dims[2],"nearby");
        }
      }
    }

    for(var h=0;h<lines.length;h++){
      var header=lines[h];
      if(!(header.up.includes("RWY")&&(header.up.includes("DIMENSION")||header.up.includes("LENGTH")||header.up.includes("WIDTH"))))continue;

      var lengthCol=null,widthCol=null,rwyCol=null;
      header.items.forEach(function(it){
        if(rwyCol==null&&/\bRWY\b/.test(it.up))rwyCol=it.x;
        if(lengthCol==null&&/LENGTH|LEN\b/.test(it.up))lengthCol=it.x;
        if(widthCol==null&&/WIDTH|WID\b/.test(it.up))widthCol=it.x;
      });

      if(lengthCol==null)continue;
      for(var r=h+1;r<Math.min(lines.length,h+20);r++){
        var row=lines[r],rm=row.up.match(/(?:^|\s)(\d{2}[LCR]?)(?:\s|$)/);
        if(!rm)continue;
        var len=nearestNumber(row.items,lengthCol,120),wid=widthCol!=null?nearestNumber(row.items,widthCol,100):null;
        if(len)addRunwayDim(byRwy,rm[1],len,wid,"table");
      }
    }

    return Array.from(byRwy.values()).sort(function(a,b){return a.rwy.localeCompare(b.rwy);});
  }

  async function airportInfo(icao){
    var local=charts.filter(function(c){return c.airport===icao;});
    var key=icao+"|"+local.map(function(c){return c.id;}).join(",");
    if(cache.has(key))return cache.get(key);

    var elevation="—",freqs=[],freqSet=new Set(),declaredMap=new Map(),dimMap=new Map();

    for(var i=0;i<local.length;i++){
      var lay=await layout(local[i]);

      if(elevation==="—"){
        var e=findElevation(lay.lines);
        if(e!=="—")elevation=e;
      }

      findFrequencies(lay.lines).forEach(function(f){
        var k=f.label+" "+f.freq;
        if(!freqSet.has(k)){freqSet.add(k);freqs.push(f);}
      });

      findDeclared(lay).forEach(function(d){
        var old=declaredMap.get(d.rwy)||{rwy:d.rwy,tora:null,toda:null,asda:null,lda:null};
        old.tora=old.tora||d.tora;old.toda=old.toda||d.toda;old.asda=old.asda||d.asda;old.lda=old.lda||d.lda;
        declaredMap.set(d.rwy,old);
      });

      findRunwayDimensions(lay).forEach(function(d){
        var old=dimMap.get(d.rwy);
        if(!old||(+d.length)>(+old.length||0))dimMap.set(d.rwy,d);
      });
    }

    freqs.sort(function(a,b){
      var ra=serviceRank(a.label),rb=serviceRank(b.label);
      if(ra!==rb)return ra-rb;
      return parseFloat(a.freq)-parseFloat(b.freq);
    });

    var out={
      elevation:elevation,
      freqs:freqs,
      declared:Array.from(declaredMap.values()).sort(function(a,b){return a.rwy.localeCompare(b.rwy);}),
      dimensions:Array.from(dimMap.values()).sort(function(a,b){return a.rwy.localeCompare(b.rwy);}),
      runways:runwaysForAirport(icao),
      plates:local.length
    };
    cache.set(key,out);return out;
  }

  function freqHtml(freqs){
    if(!freqs.length)return '<div class="small muted">Frequenze non riconosciute automaticamente.</div>';
    return '<div class="v23-freq-list">'+freqs.map(function(f){
      return '<div class="v23-freq"><span>'+esc(f.label)+'</span><b>'+esc(f.freq)+'</b></div>';
    }).join("")+'</div>';
  }

  function dimensionsHtml(info){
    if(!info.dimensions.length)return '<div class="small muted">Dimensioni pista non riconosciute automaticamente nelle plate.</div>';
    return '<table class="runway-dist-table"><thead><tr><th>RWY</th><th>Lunghezza</th><th>Larghezza</th></tr></thead><tbody>'
      +info.dimensions.map(function(d){
        return '<tr><td>'+esc(d.rwy)+'</td><td>'+esc(d.length)+' m</td><td>'+(d.width?esc(d.width)+' m':'—')+'</td></tr>';
      }).join("")+'</tbody></table>';
  }

  function declaredHtml(info){
    if(!info.declared.length)return '<div class="small muted">TORA/TODA/LDA non riconosciute automaticamente nelle plate.</div>';
    return '<table class="runway-dist-table"><thead><tr><th>RWY</th><th>TORA</th><th>TODA</th><th>ASDA</th><th>LDA</th></tr></thead><tbody>'
      +info.declared.map(function(d){
        return '<tr><td>'+esc(d.rwy)+'</td><td>'+esc(d.tora||"—")+'</td><td>'+esc(d.toda||"—")+'</td><td>'+esc(d.asda||"—")+'</td><td>'+esc(d.lda||"—")+'</td></tr>';
      }).join("")+'</tbody></table>';
  }

  function airportHtml(e,info){
    return '<div class="entity-title">'+esc(e.label)+'</div>'
      +'<div style="font-weight:700">'+esc(e.name||"Aerodrome")+'</div>'
      +'<span class="entity-kind">AERODROME</span>'
      +'<div class="airport-info-grid"><b>Elevation</b><span>'+esc(info.elevation)+'</span><b>Runways</b><span>'+esc(info.runways.join(" · ")||"—")+'</span><b>Plate lette</b><span>'+info.plates+'</span></div>'
      +'<div class="v23-airport-section"><h4>Frequenze</h4>'+freqHtml(info.freqs)+'</div>'
      +'<div class="v23-airport-section"><h4>Dimensioni pista</h4>'+dimensionsHtml(info)+'</div>'
      +'<div class="v23-airport-section"><h4>Distanze dichiarate</h4>'+declaredHtml(info)+'</div>'
      +'<div class="map-actions"><button class="primary" data-role="dep">DEP</button><button class="primary" data-role="dest">DEST</button><button class="primary" data-role="altn">ALTN</button></div>'
      +'<button class="entity-link" data-aip="1"><span class="online-pill">● ONLINE</span> AIP Italia · ENAV ↗</button>'
      +'<button class="entity-link" data-notam="1"><span class="online-pill">● ONLINE</span> NOTAM · Desk Aeronautico ↗</button>'
      +'<div class="airport-info-note">Elevazione, frequenze, dimensioni pista e distanze dichiarate vengono cercate in tutte le plate locali disponibili. Verificare sempre AIP/NOTAM correnti per uso operativo.</div>';
  }

  var oldInspector=renderMapInspector;
  renderMapInspector=function(e){
    if(e&&e.type==="airport"){
      var box=document.getElementById("mapInspector");if(!box)return;
      box.innerHTML='<div class="entity-title">'+esc(e.label)+'</div><span class="entity-kind">AERODROME</span><div class="small muted">Analisi di tutte le plate aeroporto…</div>';

      airportInfo(e.label).then(function(info){
        if(!mapSelected||mapSelected.label!==e.label)return;
        box.innerHTML=airportHtml(e,info);

        box.querySelectorAll("[data-role]").forEach(function(btn){
          btn.addEventListener("click",function(){mapSetAirport(btn.dataset.role,e.label);});
        });
        var aip=box.querySelector("[data-aip]");if(aip)aip.addEventListener("click",function(){openAipOnline(e.label);});
        var notam=box.querySelector("[data-notam]");if(notam)notam.addEventListener("click",function(){openNotamOnline(e.label);});
      });
      return;
    }
    return oldInspector(e);
  };
})();
