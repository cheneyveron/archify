    /* Fork (atlas phase 2): facets and cross-diagram identity.
       Injected only into pages built by `archify atlas build`. Adds a facet
       switcher to the page header and an "other facets" block to the
       Semantic Passport, and makes cross-diagram Markdown links keep the
       reader's place. Navigation reuses the upstream #focus=<id> deep link,
       so the target page opens with the node selected. Data comes from one
       JSON block outside the SVG; canonical exports never carry it. */
    (function () {
      if (typeof Archify === 'undefined' || !Archify.focus) return;
      var dataElement = document.getElementById('archify-atlas-data');
      if (!dataElement) return;
      var data = null;
      try { data = JSON.parse(dataElement.textContent || 'null'); } catch (_) { data = null; }
      if (!data || typeof data !== 'object' || !data.diagrams || !Array.isArray(data.facets)) return;
      var has = Object.prototype.hasOwnProperty;
      var labels = data.labels && typeof data.labels === 'object' ? data.labels : {};
      function text(key, fallback) { return typeof labels[key] === 'string' ? labels[key] : fallback; }
      var diagrams = data.diagrams;
      var current = data.current;
      var currentDiagram = has.call(diagrams, current) ? diagrams[current] : null;
      if (!currentDiagram) return;
      var facets = data.facets;
      var facetById = {};
      facets.forEach(function (facet) { facetById[facet.id] = facet; });
      var kinds = Array.isArray(data.kinds) ? data.kinds : [];
      var relations = Array.isArray(data.relations) ? data.relations : [];
      var safePage = /^[A-Za-z0-9][A-Za-z0-9._-]*\.html$/;
      /* Build-time shortest routes: entity -> facet -> { distance, candidates }
         over "same entity across diagrams + relations in both directions"
         (renderers/shared/atlas/atlas-context.mjs facetRoutes). */
      var routes = data.routes && typeof data.routes === 'object' ? data.routes : {};
      var kindById = {};
      kinds.forEach(function (kind) { kindById[kind.id] = kind; });

      function element(tag, className, content) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (content != null) node.textContent = content;
        return node;
      }

      /* Entity index: entity -> [{ diagram, node, label }] in facet order. */
      var occurrences = {};
      facets.forEach(function (facet) {
        (facet.diagrams || []).forEach(function (diagramId) {
          var diagram = diagrams[diagramId];
          if (!diagram || !diagram.nodes) return;
          Object.keys(diagram.nodes).forEach(function (nodeId) {
            var node = diagram.nodes[nodeId];
            if (!node || !node.entity) return;
            (occurrences[node.entity] = occurrences[node.entity] || []).push({ diagram: diagramId, node: nodeId, label: node.label || nodeId });
          });
        });
      });
      function entityOf(nodeId) {
        var node = currentDiagram.nodes && has.call(currentDiagram.nodes, nodeId) ? currentDiagram.nodes[nodeId] : null;
        return node && node.entity ? node.entity : null;
      }
      function entityLabel(entity) {
        var list = occurrences[entity];
        return list && list.length ? list[0].label : entity;
      }
      function related(entity) {
        var out = [];
        relations.forEach(function (relation) {
          if (relation.from === entity) out.push({ kind: relation.kind, direction: 'out', entity: relation.to, note: relation.note });
          if (relation.to === entity) out.push({ kind: relation.kind, direction: 'in', entity: relation.from, note: relation.note });
        });
        return out;
      }

      /* Navigation keeps the viewer context (theme, embed, present). */
      function pageHref(diagramId, nodeId, via) {
        var diagram = diagrams[diagramId];
        if (!diagram || !safePage.test(diagram.href || '')) return null;
        var params = new URLSearchParams();
        var currentParams = new URLSearchParams(location.search);
        ['theme', 'embed', 'present'].forEach(function (key) {
          if (currentParams.has(key)) params.set(key, currentParams.get(key));
        });
        var query = params.toString();
        return diagram.href + (query ? '?' + query : '')
          + (nodeId ? '#focus=' + encodeURIComponent(nodeId) + (via ? '&atlas-via=' + encodeURIComponent(via) : '') : '');
      }
      function focusLocal(nodeId) {
        Archify.focus.set(nodeId, { toggle: false });
        if (Archify.view && typeof Archify.view.reveal === 'function') {
          try { Archify.view.reveal([nodeId], { includeNeighbors: true, reason: 'focus' }); } catch (_) {}
        }
      }
      function go(diagramId, nodeId, via) {
        if (diagramId === current) {
          if (nodeId) {
            landing = via ? { via: via, node: nodeId } : null;
            focusLocal(nodeId);
            stateKey = '';
            scheduleSync();
          }
          return true;
        }
        var href = pageHref(diagramId, nodeId, via);
        if (!href) return false;
        location.assign(href);
        return true;
      }

      /* Facet switch: the nearest entity drawn in the target facet over the
         route graph (0 = same entity, 1 = directly related, up to maxHops),
         first in deterministic order; otherwise the facet's entry diagram. */
      function pickPlace(places, facetId) {
        if (!places || !places.length) return null;
        // Staying on the current page wins when it belongs to the facet.
        for (var j = 0; j < places.length; j += 1) {
          if (places[j].diagram === current && currentDiagram.facet === facetId) return places[j];
        }
        return places[0];
      }
      function routeTo(entity, facetId) {
        var byFacet = entity && has.call(routes, entity) ? routes[entity] : null;
        return byFacet && has.call(byFacet, facetId) ? byFacet[facetId] : null;
      }
      function facetTarget(facet) {
        var active = Archify.focus.active ? Archify.focus.active() : null;
        var entity = typeof active === 'string' ? entityOf(active) : null;
        var route = routeTo(entity, facet.id);
        var first = route && route.candidates && route.candidates[0];
        var place = first ? pickPlace(first.places, facet.id) : null;
        if (place) {
          return {
            diagram: place.diagram,
            node: place.node,
            reason: route.distance === 0 ? 'same-entity' : route.distance === 1 ? 'related-entity' : 'indirect',
            distance: route.distance,
            candidates: route.candidates.length,
            via: route.distance >= 2 ? entity : null
          };
        }
        return { diagram: facet.entry, node: null, reason: 'entry' };
      }

      /* Header: facet switcher (+ diagrams of the current facet). */
      var header = document.querySelector('.container > .header') || document.querySelector('.header');
      var nav = null;
      if (header) {
        nav = element('nav', 'atlas-facets no-print');
        nav.id = 'atlas-facets';
        nav.setAttribute('aria-label', text('facets', 'Facets'));
        if (data.title) {
          var atlasTitle = element('span', 'atlas-facets-title', data.title);
          nav.appendChild(atlasTitle);
        }
        var tabs = element('div', 'atlas-facets-tabs');
        tabs.setAttribute('role', 'list');
        facets.forEach(function (facet) {
          var link = element('a', 'atlas-facet', facet.label);
          link.setAttribute('role', 'listitem');
          link.setAttribute('data-atlas-facet', facet.id);
          var href = pageHref(facet.entry, null);
          if (href) link.href = href;
          if (facet.description) link.title = facet.description;
          if (facet.id === currentDiagram.facet) {
            link.setAttribute('aria-current', 'true');
            link.classList.add('is-current');
          }
          tabs.appendChild(link);
        });
        nav.appendChild(tabs);
        var currentFacet = facetById[currentDiagram.facet];
        if (currentFacet && currentFacet.diagrams && currentFacet.diagrams.length > 1) {
          var list = element('div', 'atlas-facet-diagrams');
          list.setAttribute('role', 'list');
          list.setAttribute('aria-label', text('diagrams', 'Diagrams in this facet'));
          currentFacet.diagrams.forEach(function (diagramId, index) {
            var diagram = diagrams[diagramId];
            if (!diagram) return;
            var item = element('a', 'atlas-facet-diagram', diagram.title || diagramId);
            item.setAttribute('role', 'listitem');
            item.setAttribute('data-atlas-diagram', diagramId);
            var itemHref = pageHref(diagramId, null);
            if (itemHref) item.href = itemHref;
            if (index === 0) item.appendChild(element('small', '', text('entry', 'entry')));
            if (diagramId === current) {
              item.setAttribute('aria-current', 'page');
              item.classList.add('is-current');
            }
            list.appendChild(item);
          });
          nav.appendChild(list);
        }
        var anchor = header.querySelector('.header-row');
        header.insertBefore(nav, anchor || header.firstChild);
      }

      /* Passport: "other facets" block for the focused node. */
      var chip = document.getElementById('focus-chip');
      var svg = document.querySelector('.diagram-container svg');
      var section = null;
      if (chip) {
        section = element('div', 'semantic-passport-drilldowns atlas-crossref');
        section.id = 'atlas-crossref';
        section.hidden = true;
        var anchorNode = document.getElementById('focus-drilldowns') || document.getElementById('atlas-passport') || document.getElementById('focus-evidence');
        if (anchorNode && anchorNode.parentNode) anchorNode.parentNode.insertBefore(section, anchorNode.nextSibling);
        else section = null;
      }

      function occurrenceLink(occurrence, primary) {
        var diagram = diagrams[occurrence.diagram];
        var facet = diagram ? facetById[diagram.facet] : null;
        var link = element('a', 'semantic-passport-drilldown atlas-crossref-link');
        link.setAttribute('data-atlas-goto-diagram', occurrence.diagram);
        link.setAttribute('data-atlas-goto-node', occurrence.node);
        var href = pageHref(occurrence.diagram, occurrence.node);
        link.href = occurrence.diagram === current ? '#focus=' + encodeURIComponent(occurrence.node) : (href || '#');
        link.appendChild(element('span', '', primary || occurrence.label));
        var title = diagram ? String(diagram.title || occurrence.diagram) : occurrence.diagram;
        var where = occurrence.diagram === current
          ? text('here', 'on this page')
          : (facet && title.indexOf(facet.label) !== 0 ? facet.label + ' · ' : '') + title;
        link.appendChild(element('small', '', where));
        return link;
      }

      function pathText(path) {
        // "via PostgreSQL · runs on": intermediate entities, then the last hop's kind.
        if (!path || !path.length) return '';
        var middle = path.slice(0, -1).map(function (step) { return entityLabel(step.entity); });
        var last = path[path.length - 1];
        var kind = kindById[last.kind];
        var kindText = kind ? (last.direction === 'out' ? kind.label : kind.inverse) : last.kind;
        return (middle.length ? text('via', 'via') + ' ' + middle.join(' → ') + ' · ' : '') + kindText;
      }
      function candidateLinks(candidates, facetId, skipNode) {
        var links = [];
        candidates.forEach(function (candidate) {
          var place = pickPlace(candidate.places, facetId);
          if (!place || (skipNode && place.diagram === current && place.node === skipNode)) return;
          var link = occurrenceLink({ diagram: place.diagram, node: place.node, label: entityLabel(candidate.entity) });
          var small = link.querySelector('small');
          if (small) small.textContent = pathText(candidate.path);
          link.setAttribute('data-atlas-distance', String(candidate.path.length));
          links.push(link);
        });
        return links;
      }
      var COLLAPSE_AFTER = 3;
      function appendLinks(list, links) {
        links.slice(0, COLLAPSE_AFTER).forEach(function (link) { list.appendChild(link); });
        if (links.length > COLLAPSE_AFTER) {
          var more = element('details', 'atlas-crossref-more');
          more.appendChild(element('summary', '', text('more', '{n} more').replace('{n}', String(links.length - COLLAPSE_AFTER))));
          links.slice(COLLAPSE_AFTER).forEach(function (link) { more.appendChild(link); });
          list.appendChild(more);
        }
      }

      /* Arrival through an indirect facet switch (#focus=<id>&atlas-via=<entity>):
         the other candidates at the same distance stay visible on this page. */
      var landing = null;
      try {
        var hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
        if (hashParams.get('atlas-via') && hashParams.get('focus')) landing = { via: hashParams.get('atlas-via'), node: hashParams.get('focus') };
      } catch (_) {}

      var stateKey = '';
      function sync() {
        if (!section) return;
        var pinned = Archify.focus.relationship ? Archify.focus.relationship() : null;
        var active = Archify.focus.active ? Archify.focus.active() : null;
        var entity = !chip.hidden && !pinned && typeof active === 'string' ? entityOf(active) : null;
        var landed = landing && entity && landing.node === active ? landing : null;
        var key = entity ? active + '|' + entity + '|' + (landed ? landed.via : '') : '';
        if (key === stateKey) return;
        stateKey = key;
        section.textContent = '';
        if (!entity) {
          section.hidden = true;
          reposition();
          return;
        }
        var head = element('span', 'semantic-passport-drilldowns-label', text('otherFacets', 'Other facets'));
        head.appendChild(element('code', 'atlas-crossref-entity', entity));
        section.appendChild(head);
        var count = 0;
        if (landed) {
          var arrival = routeTo(landed.via, currentDiagram.facet);
          var others = arrival ? candidateLinks(arrival.candidates, currentDiagram.facet, active) : [];
          if (others.length) {
            var arrivalGroup = element('div', 'atlas-crossref-group atlas-crossref-arrival');
            arrivalGroup.appendChild(element('span', 'atlas-crossref-kind', text('alsoFrom', 'Also reachable from {label}').replace('{label}', entityLabel(landed.via))));
            var arrivalList = element('div', 'semantic-passport-drilldowns-list');
            appendLinks(arrivalList, others);
            count += others.length;
            arrivalGroup.appendChild(arrivalList);
            section.appendChild(arrivalGroup);
          }
        }
        var same = (occurrences[entity] || []).filter(function (occurrence) { return occurrence.diagram !== current; });
        if (same.length) {
          var group = element('div', 'atlas-crossref-group');
          group.appendChild(element('span', 'atlas-crossref-kind', text('sameEntity', 'Same entity')));
          var list = element('div', 'semantic-passport-drilldowns-list');
          same.forEach(function (occurrence) { list.appendChild(occurrenceLink(occurrence)); count += 1; });
          group.appendChild(list);
          section.appendChild(group);
        }
        var links = related(entity);
        kinds.forEach(function (kind) {
          ['out', 'in'].forEach(function (direction) {
            var matches = links.filter(function (link) { return link.kind === kind.id && link.direction === direction; });
            if (!matches.length) return;
            var group = element('div', 'atlas-crossref-group');
            group.setAttribute('data-atlas-kind', kind.id);
            group.setAttribute('data-atlas-direction', direction);
            group.appendChild(element('span', 'atlas-crossref-kind', direction === 'out' ? kind.label : kind.inverse));
            var list = element('div', 'semantic-passport-drilldowns-list');
            matches.forEach(function (match) {
              var places = occurrences[match.entity] || [];
              if (!places.length) {
                var missing = element('span', 'atlas-crossref-missing', entityLabel(match.entity) + ' · ' + text('notDrawn', 'not drawn'));
                list.appendChild(missing);
                return;
              }
              places.forEach(function (occurrence) {
                var link = occurrenceLink(occurrence);
                if (match.note) link.title = match.note;
                list.appendChild(link);
                count += 1;
              });
            });
            group.appendChild(list);
            section.appendChild(group);
          });
        });
        // Indirect: facets that no direct item reaches, by nearest route.
        var ownRoutes = has.call(routes, entity) ? routes[entity] : {};
        facets.forEach(function (facet) {
          var route = ownRoutes[facet.id];
          if (!route || route.distance < 2) return;
          var links = candidateLinks(route.candidates, facet.id, null);
          if (!links.length) return;
          var group = element('div', 'atlas-crossref-group atlas-crossref-indirect');
          group.setAttribute('data-atlas-facet', facet.id);
          group.appendChild(element('span', 'atlas-crossref-kind', facet.label + ' · ' + text('indirect', 'indirect')));
          var list = element('div', 'semantic-passport-drilldowns-list');
          appendLinks(list, links);
          count += links.length;
          group.appendChild(list);
          section.appendChild(group);
        });
        section.hidden = count === 0;
        reposition();
      }
      function reposition() {
        if (Archify.focus.reposition) {
          try { Archify.focus.reposition(); } catch (_) {}
        }
      }
      var scheduled = false;
      function scheduleSync() {
        if (scheduled) return;
        scheduled = true;
        (window.requestAnimationFrame || window.setTimeout)(function () { scheduled = false; sync(); });
      }
      if (section && typeof MutationObserver === 'function') {
        var observer = new MutationObserver(scheduleSync);
        observer.observe(chip, { attributes: true, attributeFilter: ['hidden'] });
        if (svg) observer.observe(svg, { attributes: true, attributeFilter: ['data-relationship-pin-active', 'data-focus-active'] });
        var focusId = document.getElementById('focus-id');
        if (focusId) observer.observe(focusId, { childList: true, characterData: true, subtree: true });
      }
      sync();

      /* Clicks: Passport cross-references and cross-diagram Markdown links.
         Window capture, like the reader drawer, so the Passport's own
         outside-click handling never sees them. */
      window.addEventListener('click', function (event) {
        var target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Facet tabs run before the viewer's document-capture outside-click
        // handler, which would otherwise clear the selection we carry over.
        var facetLink = nav && nav.contains(target) ? target.closest('a[data-atlas-facet]') : null;
        if (facetLink) {
          var facet = facetById[facetLink.getAttribute('data-atlas-facet')];
          if (!facet) return;
          var destination = facetTarget(facet);
          event.preventDefault();
          event.stopPropagation();
          if (destination.diagram === current && !destination.node) return;
          go(destination.diagram, destination.node, destination.via);
          return;
        }
        // Diagram chips of the current facet carry the selection when the
        // focused entity is drawn in the target diagram.
        var diagramLink = nav && nav.contains(target) ? target.closest('a[data-atlas-diagram]') : null;
        if (diagramLink) {
          var targetDiagram = diagramLink.getAttribute('data-atlas-diagram');
          var activeNode = Archify.focus.active ? Archify.focus.active() : null;
          var activeEntity = typeof activeNode === 'string' ? entityOf(activeNode) : null;
          var match = null;
          (activeEntity ? occurrences[activeEntity] || [] : []).forEach(function (occurrence) {
            if (!match && occurrence.diagram === targetDiagram) match = occurrence;
          });
          event.preventDefault();
          event.stopPropagation();
          if (targetDiagram === current && !match) return;
          go(targetDiagram, match ? match.node : null);
          return;
        }
        var crossref = target.closest('a[data-atlas-goto-diagram]');
        if (crossref && section && section.contains(crossref)) {
          event.preventDefault();
          event.stopPropagation();
          go(crossref.getAttribute('data-atlas-goto-diagram'), crossref.getAttribute('data-atlas-goto-node'));
          if (crossref.getAttribute('data-atlas-goto-diagram') === current) scheduleSync();
          return;
        }
        var markdownLink = target.closest('a[data-atlas-goto]');
        if (markdownLink) {
          var page = markdownLink.getAttribute('data-atlas-goto');
          var diagramId = null;
          Object.keys(diagrams).forEach(function (id) { if (diagrams[id].href === page) diagramId = id; });
          if (!diagramId) return;
          event.preventDefault();
          event.stopPropagation();
          go(diagramId, markdownLink.getAttribute('data-atlas-goto-node'));
        }
      }, true);

      Archify.atlas = {
        current: function () { return current; },
        facet: function () { return currentDiagram.facet; },
        facetTarget: function (facetId) { return facetById[facetId] ? facetTarget(facetById[facetId]) : null; },
        route: function (entity, facetId) { return routeTo(entity, facetId); },
        entityOf: entityOf,
        occurrences: function (entity) { return (occurrences[entity] || []).slice(); },
        go: go
      };
    })();
