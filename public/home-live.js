(function () {
  function setActive(tabs, active) {
    tabs.forEach(function (b) {
      var on = b.getAttribute("data-filter") === active;
      b.classList.toggle("bg-light-surface-container", on);
      b.classList.toggle("text-light-on-surface", on);
      b.classList.toggle("bg-light-surface", !on);
      b.classList.toggle("text-light-on-surface-variant", !on);
      b.style.backgroundColor = on ? "#e9e9ec" : "#ffffff";
      b.style.color = on ? "#09090b" : "#52525b";
      b.style.fontWeight = on ? "600" : "400";
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
  }
  document.addEventListener("DOMContentLoaded", function () {
    var tabs = Array.prototype.slice.call(document.querySelectorAll(".filter-tab"));
    var rows = Array.prototype.slice.call(document.querySelectorAll("#payout-table-body tr[data-status]"));
    if (!tabs.length || !rows.length) return;
    function apply(filter) {
      setActive(tabs, filter);
      rows.forEach(function (row) {
        row.style.display = filter === "all" || row.getAttribute("data-status") === filter ? "" : "none";
      });
    }
    tabs.forEach(function (b) {
      b.addEventListener("click", function () { apply(b.getAttribute("data-filter")); });
    });
    apply("all");
  });
})();
