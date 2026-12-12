
(function(){
  var cache=new Map(),layoutCache=new Map();

  async function layout(chart){
    if(layoutCache.has(chart.id))return layoutCache.get(chart.id);
    try{
      var pdf=await getPDF(chart.docId),pg=await pdf.getPage(chart.page),vp=pg.getViewport({scale:1}),tc=await pg.getTextContent(),items=[];
      (tc.items||[]).forEach(function(it){
        var raw=String(it&&it.str||"").trim();if(!raw||!it.transform)return;
        var tr;try{tr=pdfjsLib.Util.transform(vp.transform,it.transform);}catch(e){tr=it.transform;}
        items.push({
          text:raw,up:raw.toUpperCase(),
          x:Number(tr[4])||0,y:Number(tr[5])||0,
          w:Math.abs(Number(it.width)||0),
          h:Math.max(1,Math.abs(Number(tr[3])||Number(it.height)||6))
        });
      });
      var lines=[];
      items.forEach(function(it){
        var tol=Math.max(3.5,Math.min(7,it.h*.42));
        var l=lines.find(function(x){return Math.abs(x.y-it.y)<tol;});
        if(!l){l={y:it.y,items:[]};lines.push(l);}
        l.items.push(it);
      });
      lines.forEach(function(l){
        l.items.sort(function(a,b){return a.x-b.x;});
        l.text=l.items.map(function(x){return x.text;}).join(" ").replace(/\s+/g," ").trim();
        l.up=l.text.toUpperCase();
      });
      lines.sort(function(a,b){return a.y-b.y;});
      var out={items:items,lines:lines,width:vp.width,height:vp.height};
      layoutCache.set(chart.id,out);return out;
    }catch(e){console.warn("Airport plate layout",chart&&chart.id,e);return {items:[],lines:[],width:0,height:0};}
  }

  function findElevation(lines){
    var patterns=[
      /\b(?:LOCATION\s+)?ELEV(?:ATION)?\s*[:\-]?\s*(\d{1,5})\s*['′]?\s*\/\s*(\d{1,4})\s*M\b/i,
      /\b(?:AERODROME|AD|ARP)\s+ELEV(?:ATION)?\b[^0-9]{0,30}(\d{1,5})\s*(?:FT|FEET|['′])?/i,
      /\bELEV(?:ATION)?\s*[:\-]?\s*(\d{1,5})\s*(?:FT|FEET|['′])\b/i,
      /\bAD\s+ELEV\s+(\d{1,5})\b/i
    ];
    for(var i=0;i<lines.length;i++){
      var u=lines[i].up;
      if(/THR|TDZ|OBST/.test(u))continue;
      for(var p=0;p<patterns.length;p++){
        var m=u.match(patterns[p]);
        if(!m)continue;
        if(m[2])return m[1]+" ft / "+m[2]+" m";
        var ft=parseInt(m[1],10);
        if(Number.isFinite(ft))return ft+" ft / "+Math.round(ft*.3048)+" m";
      }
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
    var before=new RegExp("\\b("+services+")\\b[^0-9]{0,60}((?:11[89]|12\\d|13[0-6])\\.\\d{2,3})\\b","g");
    var after=new RegExp("\\b((?:11[89]|12\\d|13[0-6])\\.\\d{2,3})\\b[^A-Z0-9]{0,40}\\b("+services+")\\b","g");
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
    return out.slice(0,20);
  }

  function reciprocal(rwy){
    var m=String(rwy||"").toUpperCase().match(/^(\d{2})([LCR]?)$/);
    if(!m)return null;
    var n=parseInt(m[1],10);if(!Number.isFinite(n)||n<1||n>36)return null;
    var rn=((n+17)%36)+1;
    var side=m[2]==="L"?"R":m[2]==="R"?"L":m[2];
    return String(rn).padStart(2,"0")+side;
  }

  function runwayTokens(text){
    var u=String(text||"").toUpperCase(),out=[],seen=new Set(),m;
    var explicit=/(?:RWY\s*)?(\d{2}[LCR]?)(?:\s*\(\s*\d{2,3}\s*°?\s*\))?/g;
    while((m=explicit.exec(u))){
      var r=m[1];
      if(!/^\d{2}[LCR]?$/.test(r))continue;
      var n=parseInt(r,10);if(n<1||n>36)continue;
      if(!seen.has(r)){seen.add(r);out.push(r);}
    }
    return out;
  }

  function numericItems(line){
    return (line.items||[]).map(function(it){
      var m=it.up.match(/^\s*(\d{3,5})\s*$/);
      return m?{v:m[1],x:it.x}:null;
    }).filter(Boolean);
  }
  function nearestNumber(line,x,maxDx){
    var nums=numericItems(line),best=null,bd=Infinity;
    nums.forEach(function(n){var d=Math.abs(n.x-x);if(d<bd){bd=d;best=n.v;}});
    return bd<=maxDx?best:null;
  }

  function headerColumns(line){
    var cols={};
    (line.items||[]).forEach(function(it){
      var u=it.up;
      ["TORA","TODA","ASDA","LDA"].forEach(function(k){if(cols[k]==null&&u.indexOf(k)>=0)cols[k]=it.x;});
      if(cols.DIM==null&&/DIMENSION|DIMENSIONS|DIM\.|DIM\b/.test(u))cols.DIM=it.x;
      if(cols.SURFACE==null&&/SURFACE/.test(u))cols.SURFACE=it.x;
      if(cols.RWY==null&&/\bRWY\b/.test(u))cols.RWY=it.x;
    });
    return cols;
  }

  function findDeclared(layoutObj){
    var lines=layoutObj.lines,byRwy=new Map();

    function merge(rwy,row){
      if(!rwy)return;
      var old=byRwy.get(rwy)||{rwy:rwy,tora:null,toda:null,asda:null,lda:null};
      ["tora","toda","asda","lda"].forEach(function(k){old[k]=old[k]||row[k]||null;});
      if(old.tora||old.toda||old.asda||old.lda)byRwy.set(rwy,old);
    }

    for(var i=0;i<lines.length;i++){
      var h=lines[i],u=h.up;
      var hasTora=u.indexOf("TORA")>=0,hasToda=u.indexOf("TODA")>=0,hasAsda=u.indexOf("ASDA")>=0,hasLda=u.indexOf("LDA")>=0;
      if(!(hasTora||hasToda||hasAsda||hasLda))continue;
      if(!(hasTora||hasLda))continue;

      var cols=headerColumns(h),colXs=Object.keys(cols).filter(function(k){return /TORA|TODA|ASDA|LDA/.test(k);}).map(function(k){return cols[k];}).sort(function(a,b){return a-b;});
      var maxDx=115;
      if(colXs.length>1){
        var minGap=Infinity;
        for(var g=1;g<colXs.length;g++)minGap=Math.min(minGap,colXs[g]-colXs[g-1]);
        if(Number.isFinite(minGap))maxDx=Math.max(28,minGap*.46);
      }

      for(var j=i+1;j<Math.min(lines.length,i+28);j++){
        var rowLine=lines[j],ru=rowLine.up;
        if(j>i+2&&/RWY.*(?:TORA|LDA)|DECLARED\s+DISTANCES/.test(ru))break;
        var rwys=runwayTokens(ru);
        if(!rwys.length)continue;

        var row={
          tora:cols.TORA!=null?nearestNumber(rowLine,cols.TORA,maxDx):null,
          toda:cols.TODA!=null?nearestNumber(rowLine,cols.TODA,maxDx):null,
          asda:cols.ASDA!=null?nearestNumber(rowLine,cols.ASDA,maxDx):null,
          lda:cols.LDA!=null?nearestNumber(rowLine,cols.LDA,maxDx):null
        };

        if(!(row.tora||row.toda||row.asda||row.lda)){
          var text=rowLine.up;
          row.tora=(text.match(/\bTORA\b[^0-9]{0,16}(\d{3,5})/)||[])[1]||null;
          row.toda=(text.match(/\bTODA\b[^0-9]{0,16}(\d{3,5})/)||[])[1]||null;
          row.asda=(text.match(/\bASDA\b[^0-9]{0,16}(\d{3,5})/)||[])[1]||null;
          row.lda=(text.match(/\bLDA\b[^0-9]{0,16}(\d{3,5})/)||[])[1]||null;
        }
        rwys.forEach(function(r){merge(r,row);});
      }
    }

    lines.forEach(function(l){
      var rwys=runwayTokens(l.up);if(!rwys.length)return;
      var row={
        tora:(l.up.match(/\bTORA\b[^0-9]{0,18}(\d{3,5})/)||[])[1]||null,
        toda:(l.up.match(/\bTODA\b[^0-9]{0,18}(\d{3,5})/)||[])[1]||null,
        asda:(l.up.match(/\bASDA\b[^0-9]{0,18}(\d{3,5})/)||[])[1]||null,
        lda:(l.up.match(/\bLDA\b[^0-9]{0,18}(\d{3,5})/)||[])[1]||null
      };
      rwys.forEach(function(r){merge(r,row);});
    });

    return Array.from(byRwy.values()).sort(function(a,b){return a.rwy.localeCompare(b.rwy);});
  }

  function addDimension(map,rwy,length,width,surface){
    if(!rwy||!length)return;
    var len=parseInt(length,10),wid=width?parseInt(width,10):null;
    if(!Number.isFinite(len)||len<200||len>7000)return;
    var old=map.get(rwy);
    if(!old||len>(parseInt(old.length,10)||0))map.set(rwy,{rwy:rwy,length:String(len),width:Number.isFinite(wid)?String(wid):null,surface:surface||null});
  }
  function addDimensionWithReciprocal(map,rwy,length,width,surface){
    addDimension(map,rwy,length,width,surface);
    var rec=reciprocal(rwy);if(rec)addDimension(map,rec,length,width,surface);
  }

  function findRunwayDimensions(layoutObj){
    var lines=layoutObj.lines,byRwy=new Map(),lastDim=null,lastDimY=null;

    for(var i=0;i<lines.length;i++){
      var l=lines[i],u=l.up,rwys=runwayTokens(u);
      var dm=u.match(/\b(\d{3,5})\s*[X×]\s*(\d{2,3})\s*(?:M|METRES|METERS)?\b/);
      if(dm){
        var surf=(u.match(/\b(ASPHALT|CONCRETE|GRASS|BITUMINOUS|PAVED|UNPAVED|GRAVEL|MACADAM)\b/)||[])[1]||null;
        lastDim={length:dm[1],width:dm[2],surface:surf};lastDimY=l.y;
        if(rwys.length){
          rwys.forEach(function(r){addDimensionWithReciprocal(byRwy,r,dm[1],dm[2],surf);});
        }else{
          var near=[];
          for(var k=Math.max(0,i-2);k<=Math.min(lines.length-1,i+2);k++)near=near.concat(runwayTokens(lines[k].up));
          if(near.length)near.forEach(function(r){addDimensionWithReciprocal(byRwy,r,dm[1],dm[2],surf);});
        }
      }else if(lastDim&&rwys.length&&Math.abs((l.y||0)-(lastDimY||0))<30){
        rwys.forEach(function(r){addDimensionWithReciprocal(byRwy,r,lastDim.length,lastDim.width,lastDim.surface);});
      }
    }

    for(var h=0;h<lines.length;h++){
      var header=lines[h],cols=headerColumns(header);
      if(cols.DIM==null && !/DIMENSION|LENGTH|WIDTH/.test(header.up))continue;

      for(var r=h+1;r<Math.min(lines.length,h+24);r++){
        var row=lines[r],rwys=runwayTokens(row.up);if(!rwys.length)continue;
        var dm=row.up.match(/\b(\d{3,5})\s*[X×]\s*(\d{2,3})\b/);
        if(dm){
          var surf=(row.up.match(/\b(ASPHALT|CONCRETE|GRASS|BITUMINOUS|PAVED|UNPAVED|GRAVEL|MACADAM)\b/)||[])[1]||null;
          rwys.forEach(function(rr){addDimensionWithReciprocal(byRwy,rr,dm[1],dm[2],surf);});
        }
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
        var fk=f.label+" "+f.freq;
        if(!freqSet.has(fk)){freqSet.add(fk);freqs.push(f);}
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
    return '<table class="runway-dist-table"><thead><tr><th>RWY</th><th>Dimensioni</th><th>Superficie</th></tr></thead><tbody>'
      +info.dimensions.map(function(d){
        var dim=esc(d.length)+' × '+(d.width?esc(d.width):'—')+' m';
        return '<tr><td>'+esc(d.rwy)+'</td><td>'+dim+'</td><td>'+esc(d.surface||"—")+'</td></tr>';
      }).join("")+'</tbody></table>';
  }
  function declaredHtml(info){
    if(!info.declared.length)return '<div class="small muted">Distanze dichiarate non riconosciute automaticamente nelle plate.</div>';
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
      +'<div class="airport-info-note">Elevazione, frequenze, dimensioni pista e distanze dichiarate vengono cercate in tutte le plate locali. Layout Jeppesen con Elev ft/m e tabelle RWY/Dimension/TORA/LDA supportati. Verificare sempre AIP/NOTAM correnti per uso operativo.</div>';
  }

  var oldInspector=renderMapInspector;
  renderMapInspector=function(e){
    if(e&&e.type==="airport"){
      var box=document.getElementById("mapInspector");if(!box)return;
      box.innerHTML='<div class="entity-title">'+esc(e.label)+'</div><span class="entity-kind">AERODROME</span><div class="small muted">Analisi di tutte le plate aeroporto…</div>';
      airportInfo(e.label).then(function(info){
        if(!mapSelected||mapSelected.label!==e.label)return;
        box.innerHTML=airportHtml(e,info);
        box.querySelectorAll("[data-role]").forEach(function(btn){btn.addEventListener("click",function(){mapSetAirport(btn.dataset.role,e.label);});});
        var aip=box.querySelector("[data-aip]");if(aip)aip.addEventListener("click",function(){openAipOnline(e.label);});
        var notam=box.querySelector("[data-notam]");if(notam)notam.addEventListener("click",function(){openNotamOnline(e.label);});
      });
      return;
    }
    return oldInspector(e);
  };
})();
