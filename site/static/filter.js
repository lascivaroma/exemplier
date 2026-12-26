/* Narrow a keyword index as one types. */
(function () {
  "use strict";
  function fold(text) {
    return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }
  var input = document.getElementById("find");
  var items = Array.prototype.slice.call(document.querySelectorAll(".keywords li"));
  input.hidden = false;
  input.addEventListener("input", function () {
    var wanted = fold(input.value.trim());
    items.forEach(function (item) { item.hidden = fold(item.firstElementChild.textContent).indexOf(wanted) < 0; });
  });
})();
