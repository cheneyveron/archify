    /* Fork (atlas phase 3): lifecycle status of components and connections.
       Marks the SVG elements with data-atlas-status (CSS draws them dashed /
       faded), adds a status legend under the diagram and a tag in the Semantic
       Passport. Data comes from one JSON block outside the SVG. */
    (function () {
      var dataElement = document.getElementById('archify-atlas-status-data');
      var svg = document.querySelector('.diagram-container svg');
      if (!dataElement || !svg) return;
      var data = null;
      try { data = JSON.parse(dataElement.textContent || 'null'); } catch (_) { data = null; }
      if (!data || typeof data !== 'object') return;
      var labels = data.labels || {};
      var has = Object.prototype.hasOwnProperty;
      var nodes = data.nodes && typeof data.nodes === 'object' ? data.nodes : {};
      var edges = Array.isArray(data.relationships) ? data.relationships : [];
      function attr(value) { return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }
      function text(key, fallback) { return typeof labels[key] === 'string' ? labels[key] : fallback; }
      function describe(record) {
        var parts = [];
        if (record.status && record.status !== 'live') parts.push(text(record.status, record.status));
        if (record.since) parts.push(text('since', 'since {date}').replace('{date}', record.since));
        return parts.join(' · ');
      }

      Object.keys(nodes).forEach(function (id) {
        var record = nodes[id];
        if (!record || !record.status || record.status === 'live') return;
        Array.prototype.forEach.call(svg.querySelectorAll('[data-node-id="' + attr(id) + '"]'), function (element) {
          element.setAttribute('data-atlas-status', record.status);
        });
      });
      var edgeById = {};
      edges.forEach(function (record) {
        if (record.id) edgeById[record.id] = record;
        if (!record.status || record.status === 'live') return;
        var selector = record.id
          ? '[data-edge-id="' + attr(record.id) + '"]'
          : '[data-edge-from="' + attr(record.from) + '"][data-edge-to="' + attr(record.to) + '"]' + (record.label ? '[data-edge-label="' + attr(record.label) + '"]' : '');
        Array.prototype.forEach.call(svg.querySelectorAll(selector), function (element) {
          element.setAttribute('data-atlas-status', record.status);
        });
      });

      /* Legend under the diagram */
      var counts = data.counts || {};
      var container = document.querySelector('.diagram-container');
      if (container && container.parentNode && (counts.retired || counts.planned)) {
        var legend = document.createElement('div');
        legend.className = 'atlas-status-legend';
        legend.id = 'atlas-status-legend';
        legend.setAttribute('role', 'note');
        var title = document.createElement('span');
        title.className = 'atlas-status-legend-title';
        title.textContent = text('legend', 'Status');
        legend.appendChild(title);
        ['retired', 'planned'].forEach(function (status) {
          if (!counts[status]) return;
          var item = document.createElement('span');
          item.className = 'atlas-status-legend-item';
          item.setAttribute('data-status', status);
          var swatch = document.createElement('span');
          swatch.className = 'atlas-status-swatch';
          swatch.setAttribute('aria-hidden', 'true');
          item.appendChild(swatch);
          item.appendChild(document.createTextNode(text(status, status) + ' (' + counts[status] + ')'));
          legend.appendChild(item);
        });
        container.parentNode.insertBefore(legend, container.nextSibling);
      }

      /* Passport tag */
      var chip = document.getElementById('focus-chip');
      var meta = document.getElementById('focus-passport-meta');
      if (!chip || !meta || typeof Archify === 'undefined' || !Archify.focus) return;
      var badge = document.createElement('span');
      badge.className = 'atlas-status-badge';
      badge.id = 'atlas-status-badge';
      badge.hidden = true;
      var idElement = document.getElementById('focus-id');
      meta.insertBefore(badge, idElement && idElement.parentNode === meta ? idElement : null);
      function sync() {
        var record = null;
        var prefix = '';
        var relationship = Archify.focus.relationship ? Archify.focus.relationship() : null;
        if (relationship) {
          record = relationship.id && has.call(edgeById, relationship.id) ? edgeById[relationship.id] : null;
          if (!record) {
            for (var index = 0; index < edges.length; index += 1) {
              var candidate = edges[index];
              if (!candidate.id && candidate.from === relationship.from && candidate.to === relationship.to) { record = candidate; break; }
            }
          }
          prefix = text('relationship', 'Connection') + ' · ';
        } else {
          var active = Archify.focus.active ? Archify.focus.active() : null;
          record = typeof active === 'string' && has.call(nodes, active) ? nodes[active] : null;
        }
        var label = record && !chip.hidden ? describe(record) : '';
        badge.textContent = label ? prefix + label : '';
        badge.hidden = !label;
        if (label) badge.setAttribute('data-status', record.status || 'live');
      }
      var scheduled = false;
      function scheduleSync() {
        if (scheduled) return;
        scheduled = true;
        (window.requestAnimationFrame || window.setTimeout)(function () { scheduled = false; sync(); });
      }
      if (typeof MutationObserver === 'function') {
        var observer = new MutationObserver(scheduleSync);
        observer.observe(chip, { attributes: true, attributeFilter: ['hidden'] });
        observer.observe(svg, { attributes: true, attributeFilter: ['data-relationship-pin-active', 'data-focus-active'] });
        if (idElement) observer.observe(idElement, { childList: true, characterData: true, subtree: true });
      }
      sync();
    })();
