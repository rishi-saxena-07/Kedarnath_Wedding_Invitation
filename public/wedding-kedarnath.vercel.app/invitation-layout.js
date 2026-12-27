/* Closes the gaps left by the removed story carousel and couple photo. */
(function () {
  var cuts = {
    // [from, to] heights removed from each layout; fullHeight is the original page height
    phone:   { fullHeight: 6378,  bands: [[3021, 3507], [4035, 4263], [4790, 5750]] },
    tablet:  { fullHeight: 9559,  bands: [[5450, 6161], [6731, 7095], [7640, 8490]] },
    desktop: { fullHeight: 12166, bands: [[6509, 7220], [7850, 8710], [9343, 10300]] }
  };
  Object.keys(cuts).forEach(function (key) {
    var layout = window.__LAYOUTS[key], bands = cuts[key].bands;
    function move(y) {
      return bands.reduce(function (out, b) {
        return out - Math.max(0, Math.min(y, b[1]) - b[0]);
      }, y);
    }
    function walk(n, oldTop, newTop) {
      // keep the reception card above the location section background
      if (n.n === "Grand Reception") n.z = 5;
      // fill the full width even though the page is now shorter
      if (n.src === "loc-d.webp") n.of = "cover";
      var y = oldTop, ny = newTop;
      if (n.b) {
        y = oldTop + n.b[1];
        ny = move(y);
        var h = n.b[3];
        var spans = bands.some(function (b) { return y <= b[0] && y + h >= b[1]; });
        n.b = [n.b[0], ny - newTop, n.b[2], spans ? move(y + h) - ny : h];
      }
      (n.k || []).forEach(function (c) { walk(c, y, ny); });
    }
    walk(layout.root, 0, 0);
    layout.stage.h = layout.root.b[3] = move(cuts[key].fullHeight);
  });
})();

