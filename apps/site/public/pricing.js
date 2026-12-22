// /pricing: the people counter points to the plan that fits; the switch shows monthly or yearly prices.
(function () {
  var people = 9, yearly = false;
  var out = document.getElementById("people");
  var plans = [].slice.call(document.querySelectorAll(".plan"));
  var naira = function (n) { return "₦" + Number(n).toLocaleString("en-NG"); };
  function draw() {
    out.textContent = people;
    [].forEach.call(document.querySelectorAll("[data-people]"), function (el) { el.textContent = people; });
    var fit = null;
    plans.forEach(function (p) {
      var limit = Number(p.dataset.limit || 0);
      if (limit && limit >= people && (!fit || limit < Number(fit.dataset.limit))) fit = p;
    });
    plans.forEach(function (p) {
      var limit = Number(p.dataset.limit || 0);
      p.classList.toggle("is-fit", p === fit);
      p.classList.toggle("is-small", !!limit && limit < people);
      var badge = p.querySelector(".badge");
      if (badge) badge.hidden = p !== fit;
      [].forEach.call(p.querySelectorAll("[data-monthly]"), function (el) {
        var v = yearly ? el.dataset.yearly : el.dataset.monthly;
        el.textContent = /^\d+$/.test(v) ? naira(v) : v;
      });
    });
    document.querySelector(".gap").hidden = people <= 12;
    document.querySelector("[data-step='-1']").disabled = people <= 1;
  }
  [].forEach.call(document.querySelectorAll("[data-step]"), function (b) {
    b.addEventListener("click", function () { people = Math.min(99, Math.max(1, people + Number(b.dataset.step))); draw(); });
  });
  [].forEach.call(document.querySelectorAll("input[name=cycle]"), function (r) {
    r.addEventListener("change", function () {
      yearly = r.value === "yearly";
      [].forEach.call(document.querySelectorAll(".switch label"), function (l) { l.classList.toggle("on", l.contains(r)); });
      draw();
    });
  });
  draw();
})();
