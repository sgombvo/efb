
(function(){
  var oldNavlog=renderNavlog;
  renderNavlog=function(){
    oldNavlog();
    var t=document.querySelector("#navlogWrap .navlog-total");
    if(t)t.querySelectorAll("td").forEach(function(td){td.style.position="static";td.style.left="auto";});
  };
})();
