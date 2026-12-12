
(function(){
  var oldNavlog=renderNavlog;
  renderNavlog=function(){
    oldNavlog();
    var row=document.querySelector("#navlogWrap .navlog-total");
    if(!row)return;
    var cells=Array.from(row.children);
    if(cells.length!==12){
      var dist=cells[1]?cells[1].textContent.trim():"";
      var time=cells[3]?cells[3].textContent.trim():"";
      var fuel=cells[5]?cells[5].textContent.trim():"";
      var rem=cells[6]?cells[6].textContent.trim():"";
      var vals=["TOTAL","","","","",dist,"","",time,"",fuel,rem];
      row.replaceChildren();
      vals.forEach(function(v,i){
        var td=document.createElement("td");
        td.textContent=v;
        if(i===0)td.style.textAlign="left";
        row.appendChild(td);
      });
    }
    row.querySelectorAll("td").forEach(function(td){td.style.position="static";td.style.left="auto";});
  };
})();
