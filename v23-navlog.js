
(function(){
  var oldNavlog=renderNavlog;

  function normalizeTotalRow(){
    var row=document.querySelector("#navlogWrap .navlog-total");
    if(!row)return;

    var cells=Array.from(row.children);
    if(cells.length===12){
      cells.forEach(function(td){td.style.position="static";td.style.left="auto";});
      return;
    }

    var dist=cells[1]?cells[1].textContent.trim():"";
    var time=cells[3]?cells[3].textContent.trim():"";
    var fuel=cells[5]?cells[5].textContent.trim():"";
    var rem=cells[6]?cells[6].textContent.trim():"";

    var values=["TOTAL","","","","",dist,"","",time,"",fuel,rem];
    row.replaceChildren();

    values.forEach(function(value,i){
      var td=document.createElement("td");
      td.textContent=value;
      td.style.position="static";
      td.style.left="auto";
      if(i===0)td.style.textAlign="left";
      row.appendChild(td);
    });
  }

  renderNavlog=function(){
    oldNavlog();
    normalizeTotalRow();
  };
})();
