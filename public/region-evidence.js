/* region-evidence.js — which region scopes a node has evidence for.
 *
 * Shared by the map's region filter (map.js) and the region contours
 * (scope-contours.js), so the filter and the outlines agree on which nodes
 * belong to a region. No dependencies; index.html loads it before both.
 */
(function (root) {
  'use strict';

  // normRegion mirrors the server's normScope (scope_audit.go): strip one
  // leading '#', nothing else, so the map, the audit and the live feed spell
  // a region alike. transported_scopes and scope_name keep the '#';
  // declared_regions has it stripped by the server.
  function normRegion(s) {
    s = s == null ? '' : String(s);
    return s.charAt(0) === '#' ? s.slice(1) : s;
  }

  // nodeRegionEvidence: whether the node declares the region (its advert)
  // and whether it was seen carrying the region's traffic, each on its own.
  function nodeRegionEvidence(n, region) {
    var want = normRegion(region);
    var ev = { declared: false, observed: false };
    if (!want || !n) return ev;
    var d = Array.isArray(n.declared_regions) ? n.declared_regions : [];
    for (var i = 0; i < d.length; i++) { if (normRegion(d[i]) === want) { ev.declared = true; break; } }
    var t = Array.isArray(n.transported_scopes) ? n.transported_scopes : [];
    for (var j = 0; j < t.length; j++) { if (normRegion(t[j]) === want) { ev.observed = true; break; } }
    return ev;
  }

  root.RegionEvidence = { normRegion: normRegion, nodeRegionEvidence: nodeRegionEvidence };
})(typeof window !== 'undefined' ? window : this);
