
(function(){
  var airportCache=new Map(),layoutCache=new Map();
  async function pageLayout(chart){
    if(layoutCache.has(chart.id))return layoutCache.get(chart.id);
    try{
      var pdf=await getPDF(chart.docId),pg=await pdf.getPage(chart.page),vp=pg.getViewport({scale:1}),tc=await pg.getTextContent(),items=[];
      (tc.items||[]).forEach(function(it){
        var raw=String(it&&it.str||"").trim();if(!raw||!it.transform)return;
        var tr;try{tr=pdfjsLib.Util.transform(vp.transform,it.transform);}catch(e){tr=it.transform;}
        items.push({text:raw,up:raw.toUpperCase(),x:tr[4],y:tr[5]});
      });
      var lines=[];
      items.forEach(function(it){var l=lines.find(function(x){return Math.abs(x.y-it.y)<4;});if(!l){l={y:it.y,items:[]};lines.push(l);}l.items.push(it);});
      lines.forEach(function(l){l.items.sort(function(a,b){return a.x-b.x;});l.text=l.items.map(function(x){return x.text;}).join(" ").replace(/\s+/g," ").trim();l.up=l.text.toUpperCase();});
      lines.sort(function(a,b){return a.y-b.y;});var out={lines:lines};layoutCache.set(chart.id,out);return out;
    }catch(e){return {lines:[]};}
  }
  function elevation(lines){
    var pats=[/\b(?:AERODROME|AD|ARP)\s+ELEV(?:ATION)?\b[^0-9]{0,25}(\d{1,5})\s*(?:FT|FEET)\b/i,/\bELEV(?:ATION)?\b[^0-9]{0,25}(\d{1,5})\s*(?:FT|FEET)\b/i];
    for(var i=0;i<lines.length;i++)for(var p=0;p<pats.length;p++){var m=lines[i].up.match(pats[p]);if(m&&!/THR|TDZ/.test(lines[i].up))return m[1]+" ft";}
    return "—";
  }
  function frequencies(lines){
    var out=[],seen=new Set(),re=/\b(ATIS|TWR|TOWER|GND|GROUND|APP|APPROACH|AFIS|INFO|INFORMATION|DEL|DELIVERY|DEP|DEPARTURE|RADAR|ACC|FIS)\b[^0-9]{0,40}((?:11[89]|12\d|13[0-6])\.\d{2,3})\b/g;
    lines.forEach(function(l){var m;while((m=re.exec(l.up))){var lab=m[1].replace("TOWER","TWR").replace("GROUND","GND").replace("APPROACH","APP").replace("INFORMATION","INFO").replace("DELIVERY","DEL").replace("DEPARTURE","DEP"),k=lab+" "+m[2];if(!seen.has(k)){seen.add(k);out.push(k);}}re.lastIndex=0;});
    return out.slice(0,14);
  }
  function declared(lines){
    var out=[],seen=new Set(),header=-1;
    for(var i=0;i<lines.length;i++){
      var u=lines[i].up;if(u.includes("TORA")&&u.includes("TODA")&&u.includes("LDA")){header=i;continue;}
      if(header<0||i-header>18)continue;
      var rm=u.match(/^\s*(?:RWY\s*)?(\d{2}[LCR]?)\b/);if(!rm)continue;
      var nums=u.match(/\b\d{3,5}\b/g)||[];
      if(nums.length>=3&&!seen.has(rm[1])){seen.add(rm[1]);out.push({rwy:rm[1],tora:nums[0]||null,toda:nums[1]||null,lda:nums.length>=4?nums[3]:nums[2]||null});}
    }
    return out;
  }
  async function airportInfo(icao){
    var local=charts.filter(function(c){return c.airport===icao;}),key=icao+"|"+local.map(function(c){return c.id;}).join(",");
    if(airportCache.has(key))return airportCache.get(key);
    var elev="—",freq=[],fseen=new Set(),dmap=new Map();
    for(var i=0;i<local.length;i++){
      var lay=await pageLayout(local[i]);if(elev==="—")elev=elevation(lay.lines);
      frequencies(lay.lines).forEach(function(f){if(!fseen.has(f)){fseen.add(f);freq.push(f);}});
      declared(lay.lines).forEach(function(d){if(!dmap.has(d.rwy))dmap.set(d.rwy,d);});
    }
    var out={elevation:elev,freqs:freq,declared:Array.from(dmap.values()),runways:runwaysForAirport(icao),plates:local.length};airportCache.set(key,out);return out;
  }
  function airportHtml(e,info){
    var freqText=info.freqs.length?info.freqs.join(" · "):"—";
    var dist=info.declared.length
      ? '<table class="runway-dist-table"><thead><tr><th>RWY</th><th>TORA m</th><th>TODA m</th><th>LDA m</th></tr></thead><tbody>'+info.declared.map(function(d){return "<tr><td>"+esc(d.rwy)+"</td><td>"+esc(d.tora||"—")+"</td><td>"+esc(d.toda||"—")+"</td><td>"+esc(d.lda||"—")+"</td></tr>";}).join("")+"</tbody></table>"
      : '<div class="small muted">TORA/TODA/LDA non riconosciute automaticamente.</div>';
    return '<div class="entity-title">'+esc(e.label)+'</div><div style="font-weight:700">'+esc(e.name||"Aerodrome")+'</div><span class="entity-kind">AERODROME</span>'
      +'<div class="airport-info-grid"><b>Elevation</b><span>'+esc(info.elevation)+'</span><b>Frequenze</b><span>'+esc(freqText)+'</span><b>Runways</b><span>'+esc(info.runways.join(" · ")||"—")+'</span><b>Plate lette</b><span>'+info.plates+'</span></div>'+dist
      +'<div class="map-actions"><button class="primary" data-role="dep">DEP</button><button class="primary" data-role="dest">DEST</button><button class="primary" data-role="altn">ALTN</button></div>'
      +'<button class="entity-link" data-aip="1"><span class="online-pill">● ONLINE</span> AIP Italia · ENAV ↗</button><button class="entity-link" data-notam="1"><span class="online-pill">● ONLINE</span> NOTAM · Desk Aeronautico ↗</button>'
      +'<div class="airport-info-note">Dati ricavati da tutte le plate locali disponibili. Verificare sempre AIP/NOTAM correnti per uso operativo.</div>';
  }
  var oldInspector=renderMapInspector;
  renderMapInspector=function(e){
    if(e&&e.type==="airport"){
      var box=document.getElementById("mapInspector");if(!box)return;
      box.innerHTML='<div class="entity-title">'+esc(e.label)+'</div><span class="entity-kind">AERODROME</span><div class="small muted">Analisi plate aeroporto…</div>';
      airportInfo(e.label).then(function(info){
        if(!mapSelected||mapSelected.label!==e.label)return;box.innerHTML=airportHtml(e,info);
        box.querySelectorAll("[data-role]").forEach(function(btn){btn.addEventListener("click",function(){mapSetAirport(btn.dataset.role,e.label);});});
        var aip=box.querySelector("[data-aip]");if(aip)aip.addEventListener("click",function(){openAipOnline(e.label);});
        var notam=box.querySelector("[data-notam]");if(notam)notam.addEventListener("click",function(){openNotamOnline(e.label);});
      });return;
    }
    return oldInspector(e);
  };
})();
