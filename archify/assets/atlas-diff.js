    /* Fork (atlas diff): change review on pages built by `archify atlas diff`.
       The diagram itself carries the upstream `change` marks (added / modified
       / removed ghosts, change legend); this script adds the review chrome
       around it: a "Changes" entry with a count next to the facet switcher,
       change counts on facets and diagram chips, a per-diagram change panel,
       a "this change" block in the Passport with field-level before / after,
       and Changes / Current views for modified documents in the reader drawer.
       Everything comes from one JSON block outside the SVG. Authored strings
       reach the DOM through textContent; the only innerHTML is the document
       diff that markdown.mjs / text-diff.mjs escaped at build time. */
    (function () {
      if (typeof Archify === 'undefined' || !Archify.focus) return;
      var dataElement = document.getElementById('archify-atlas-diff-data');
      if (!dataElement) return;
      var data = null;
      try { data = JSON.parse(dataElement.textContent || 'null'); } catch (_) { data = null; }
      if (!data || typeof data !== 'object' || !data.page) return;
      var has = Object.prototype.hasOwnProperty;
      var labels = data.labels && typeof data.labels === 'object' ? data.labels : {};
      var fieldLabels = labels.fields && typeof labels.fields === 'object' ? labels.fields : {};
      function text(key, fallback) { return typeof labels[key] === 'string' ? labels[key] : fallback; }
      function fieldLabel(name) { return typeof fieldLabels[name] === 'string' ? fieldLabels[name] : name; }
      var summary = data.summary || {};
      var page = data.page;
      var items = Array.isArray(page.items) ? page.items : [];
      var bodies = page.bodies && typeof page.bodies === 'object' ? page.bodies : {};
      var removedBodies = Array.isArray(page.removedBodies) ? page.removedBodies : [];
      var changesHref = /^[A-Za-z0-9][A-Za-z0-9._-]*\.html$/.test(summary.changesHref || '') ? summary.changesHref : 'changes.html';
      var current = null;
      try {
        var atlasData = JSON.parse((document.getElementById('archify-atlas-data') || {}).textContent || 'null');
        current = atlasData && atlasData.current;
      } catch (_) {}
      var svg = document.querySelector('.diagram-container svg');
      var cssEscape = function (value) { return window.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/["\\]/g, '\\$&'); };

      function element(tag, className, content) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (content != null) node.textContent = content;
        return node;
      }
      function pill(change) {
        var node = element('span', 'atlas-diff-pill atlas-diff-pill-' + change, text(change, change));
        return node;
      }
      function badge(count, title) {
        var node = element('span', 'atlas-diff-badge', String(count));
        if (title) node.title = title;
        return node;
      }
      function withTheme(href) {
        var params = new URLSearchParams();
        var currentParams = new URLSearchParams(location.search);
        ['theme', 'embed', 'present'].forEach(function (key) { if (currentParams.has(key)) params.set(key, currentParams.get(key)); });
        var query = params.toString();
        var hashIndex = href.indexOf('#');
        var base = hashIndex === -1 ? href : href.slice(0, hashIndex);
        var hash = hashIndex === -1 ? '' : href.slice(hashIndex);
        return base + (query ? '?' + query : '') + hash;
      }

      /* Lookups */
      var nodeItems = {};
      var edgeItems = {};
      var edgeByEnds = {};
      items.forEach(function (item) {
        if (item.kind === 'component') nodeItems[item.id] = item;
        else if (item.kind === 'connection') {
          if (item.id) edgeItems[item.id] = item;
          else edgeByEnds[item.from + '\u001f' + item.to + '\u001f' + (item.label || '')] = item;
        }
      });
      function nodeLabel(id) {
        var node = svg && svg.querySelector('[data-node-id="' + cssEscape(id) + '"]');
        var value = node && node.getAttribute('data-node-label');
        if (value) return value;
        return nodeItems[id] ? nodeItems[id].label || id : id;
      }
      function drawn(item) {
        if (!svg) return false;
        if (item.kind === 'component') return Boolean(svg.querySelector('[data-node-id="' + cssEscape(item.id) + '"]'));
        if (item.kind === 'connection' && item.id) return Boolean(svg.querySelector('[data-edge-id="' + cssEscape(item.id) + '"]'));
        return false;
      }
      function itemTitle(item) {
        if (item.kind === 'connection') return nodeLabel(item.from) + ' → ' + nodeLabel(item.to) + (item.label ? ' · ' + item.label : '');
        return item.label || item.id;
      }

      /* Navigation inside the page */
      function focusItem(item, bodyPath) {
        if (!item) return false;
        if (item.kind === 'component' && drawn(item)) {
          Archify.focus.set(item.id, { toggle: false });
          if (Archify.view && typeof Archify.view.reveal === 'function') {
            try { Archify.view.reveal([item.id], { includeNeighbors: true, reason: 'focus' }); } catch (_) {}
          }
        } else if (item.kind === 'connection' && item.id && drawn(item) && Archify.focus.inspectRelationshipById) {
          Archify.focus.inspectRelationshipById(item.id, { toggle: false });
        } else return false;
        var hash = (item.kind === 'component' ? 'focus=' : 'relation=') + encodeURIComponent(item.id) + (bodyPath ? '&atlas-diff=body:' + encodeURIComponent(bodyPath).replace(/%2F/g, '/') : '');
        try { history.replaceState(null, '', '#' + hash); } catch (_) {}
        if (bodyPath) openBody(bodyPath, 0);
        return true;
      }

      /* Header: "Changes" entry and counts on facets / diagram chips */
      var nav = document.getElementById('atlas-facets');
      if (nav) {
        var entry = element('a', 'atlas-diff-entry');
        entry.href = withTheme(changesHref);
        entry.setAttribute('data-atlas-diff-entry', '');
        entry.title = text('changesTitle', 'All changes since the baseline');
        entry.appendChild(element('span', '', text('changes', 'Changes')));
        entry.appendChild(badge(summary.total || 0));
        if (!summary.total) entry.classList.add('is-empty');
        var tabs = nav.querySelector('.atlas-facets-tabs');
        if (tabs && tabs.nextSibling) nav.insertBefore(entry, tabs.nextSibling);
        else nav.appendChild(entry);
        var facetCounts = summary.facets || {};
        Array.prototype.forEach.call(nav.querySelectorAll('a[data-atlas-facet]'), function (link) {
          var count = facetCounts[link.getAttribute('data-atlas-facet')];
          if (count) { link.appendChild(badge(count)); link.classList.add('atlas-diff-changed'); }
        });
        var diagramCounts = summary.diagrams || {};
        Array.prototype.forEach.call(nav.querySelectorAll('a[data-atlas-diagram]'), function (link) {
          var info = diagramCounts[link.getAttribute('data-atlas-diagram')];
          if (!info) return;
          if (info.status === 'added') { link.appendChild(element('span', 'atlas-diff-badge atlas-diff-badge-added', '+')); link.classList.add('atlas-diff-changed'); }
          else if (info.count) { link.appendChild(badge(info.count)); link.classList.add('atlas-diff-changed'); }
        });
      }

      /* Per-diagram change panel */
      var visible = items.filter(function (item) { return item.change !== 'layout'; });
      var layoutOnly = items.filter(function (item) { return item.change === 'layout'; });
      var header = document.querySelector('.container > .header') || document.querySelector('.header');
      var panel = null;
      if (header && (page.status === 'added' || visible.length || (page.meta && page.meta.length) || removedBodies.length)) {
        panel = element('details', 'atlas-diff-panel no-print');
        panel.id = 'atlas-diff-panel';
        var head = element('summary', 'atlas-diff-panel-head');
        head.appendChild(element('strong', '', page.status === 'added' ? text('diagramAdded', 'New diagram') : text('thisDiagram', 'Changes in this diagram')));
        var tally = { added: 0, modified: 0, removed: 0 };
        visible.forEach(function (item) { if (has.call(tally, item.change)) tally[item.change] += 1; });
        ['added', 'modified', 'removed'].forEach(function (change) {
          if (!tally[change]) return;
          var count = element('span', 'atlas-diff-count atlas-diff-count-' + change, (change === 'added' ? '+' : change === 'removed' ? '−' : '~') + tally[change]);
          count.title = text(change, change);
          head.appendChild(count);
        });
        panel.appendChild(head);
        var body = element('div', 'atlas-diff-panel-body');
        if (page.meta && page.meta.length) {
          var metaRow = element('div', 'atlas-diff-panel-meta');
          metaRow.appendChild(pill('modified'));
          metaRow.appendChild(element('span', '', page.meta.map(function (field) { return fieldLabel(field.field); }).join(' · ')));
          body.appendChild(metaRow);
        }
        [['component', 'components'], ['connection', 'connections'], ['boundary', 'boundaries']].forEach(function (pair) {
          var group = visible.filter(function (item) { return item.kind === pair[0]; });
          if (!group.length) return;
          var section = element('div', 'atlas-diff-panel-group');
          section.appendChild(element('span', 'atlas-diff-panel-kind', text(pair[1], pair[1])));
          var list = element('ul', 'atlas-diff-panel-list');
          group.forEach(function (item) {
            var li = element('li', 'atlas-diff-panel-item');
            var focusable = (item.kind === 'component' || (item.kind === 'connection' && item.id)) && drawn(item);
            var row = element(focusable ? 'button' : 'span', 'atlas-diff-panel-row');
            if (focusable) {
              row.type = 'button';
              row.setAttribute('data-atlas-diff-kind', item.kind);
              row.setAttribute('data-atlas-diff-id', item.id);
            }
            row.appendChild(pill(item.change));
            row.appendChild(element('span', 'atlas-diff-panel-label', itemTitle(item)));
            if (item.renamedFrom) row.appendChild(element('small', '', text('renamedFrom', 'was {id}').replace('{id}', item.renamedFrom)));
            if (item.change === 'removed' && !drawn(item) && item.kind !== 'boundary') row.appendChild(element('small', 'atlas-diff-muted', text('notDrawn', 'removed — not drawn on this page')));
            li.appendChild(row);
            var docs = Array.isArray(item.bodies) ? item.bodies : [];
            if (docs.length) {
              var docList = element('ul', 'atlas-diff-panel-docs');
              docs.forEach(function (doc) {
                var docItem = element('li', '');
                var target = null;
                if (doc.change === 'removed' || doc.detached) {
                  var removed = null;
                  removedBodies.forEach(function (candidate) { if (!removed && candidate.path === doc.path && candidate.ownerId === item.id) removed = candidate; });
                  target = element('a', 'atlas-diff-panel-doc');
                  target.href = withTheme(removed && removed.href ? removed.href : changesHref);
                } else if (focusable && has.call(bodies, doc.path)) {
                  target = element('button', 'atlas-diff-panel-doc');
                  target.type = 'button';
                  target.setAttribute('data-atlas-diff-kind', item.kind);
                  target.setAttribute('data-atlas-diff-id', item.id);
                  target.setAttribute('data-atlas-diff-body', doc.path);
                } else target = element('span', 'atlas-diff-panel-doc');
                target.appendChild(pill(doc.change === 'removed' || doc.detached ? 'removed' : doc.change));
                target.appendChild(element('code', '', doc.path));
                docItem.appendChild(target);
                docList.appendChild(docItem);
              });
              li.appendChild(docList);
            }
            list.appendChild(li);
          });
          section.appendChild(list);
          body.appendChild(section);
        });
        if (layoutOnly.length) {
          body.appendChild(element('p', 'atlas-diff-muted', text('layout', 'Layout only') + ': ' + layoutOnly.map(itemTitle).join(', ')));
        }
        var all = element('a', 'atlas-diff-panel-all', text('openAll', 'All changes') + ' →');
        all.href = withTheme(changesHref + (current ? '#diagram-' + encodeURIComponent(current) : ''));
        body.appendChild(all);
        panel.appendChild(body);
        var after = nav && nav.parentNode === header ? nav.nextSibling : header.firstChild;
        header.insertBefore(panel, after);
      }

      /* Passport: "this change" block */
      var chip = document.getElementById('focus-chip');
      var card = null;
      if (chip) {
        card = element('div', 'atlas-diff-card');
        card.id = 'atlas-diff-card';
        card.hidden = true;
        // Right under the Passport summary, above verified sources.
        var evidenceNode = document.getElementById('focus-evidence');
        var summaryNode = document.getElementById('focus-summary');
        if (evidenceNode && evidenceNode.parentNode) evidenceNode.parentNode.insertBefore(card, evidenceNode);
        else if (summaryNode && summaryNode.parentNode) summaryNode.parentNode.insertBefore(card, summaryNode.nextSibling);
        else card = null;
      }
      function valueNode(value, className) {
        var node = element(className === 'del' ? 'del' : 'ins', 'atlas-diff-value', value == null || value === '' ? text('empty', '(none)') : String(value));
        return node;
      }
      function renderField(field, item) {
        var row = element('div', 'atlas-diff-field');
        row.appendChild(element('span', 'atlas-diff-field-name', fieldLabel(field.field)));
        var value = element('div', 'atlas-diff-field-value');
        if (field.field === 'bodyContent') {
          (field.changed || []).forEach(function (bodyPath) {
            var button = element('button', 'atlas-diff-field-doc');
            button.type = 'button';
            button.setAttribute('data-atlas-diff-kind', item.kind);
            button.setAttribute('data-atlas-diff-id', item.id);
            button.setAttribute('data-atlas-diff-body', bodyPath);
            button.appendChild(element('code', '', bodyPath));
            button.appendChild(element('span', '', ' · ' + text('viewDiff', 'Changes') + ' →'));
            value.appendChild(button);
          });
        } else if (Array.isArray(field.added) || Array.isArray(field.removed)) {
          (field.removed || []).forEach(function (entry) {
            var line = element('div', 'atlas-diff-list-line');
            line.appendChild(element('span', 'atlas-diff-sign atlas-diff-sign-del', '−'));
            line.appendChild(valueNode(entry, 'del'));
            value.appendChild(line);
          });
          (field.added || []).forEach(function (entry) {
            var line = element('div', 'atlas-diff-list-line');
            line.appendChild(element('span', 'atlas-diff-sign atlas-diff-sign-add', '+'));
            line.appendChild(valueNode(entry, 'ins'));
            value.appendChild(line);
          });
          if (field.reordered && !(field.added || []).length && !(field.removed || []).length) value.appendChild(element('span', 'atlas-diff-muted', '↕'));
        } else if (Array.isArray(field.ops)) {
          var prose = element('p', 'atlas-diff-ops');
          field.ops.forEach(function (op) {
            if (op[0] === '=') prose.appendChild(document.createTextNode(op[1]));
            else prose.appendChild(element(op[0] === '+' ? 'ins' : 'del', 'atlas-diff-value', op[1]));
          });
          value.appendChild(prose);
        } else {
          value.appendChild(valueNode(field.before, 'del'));
          value.appendChild(element('span', 'atlas-diff-arrow', ' → '));
          value.appendChild(valueNode(field.after, 'ins'));
        }
        row.appendChild(value);
        return row;
      }
      function resolveItem() {
        var relationship = Archify.focus.relationship ? Archify.focus.relationship() : null;
        if (relationship) {
          if (relationship.id && has.call(edgeItems, relationship.id)) return edgeItems[relationship.id];
          var key = relationship.from + '\u001f' + relationship.to + '\u001f' + (relationship.label || '');
          return has.call(edgeByEnds, key) ? edgeByEnds[key] : null;
        }
        var active = Archify.focus.active ? Archify.focus.active() : null;
        return typeof active === 'string' && has.call(nodeItems, active) ? nodeItems[active] : null;
      }
      var cardKey = '';
      function syncCard() {
        if (!card) return;
        var item = chip.hidden ? null : resolveItem();
        var key = item ? item.kind + ':' + (item.id || '') : '';
        if (key === cardKey) return;
        cardKey = key;
        card.textContent = '';
        if (!item || item.change === 'layout') {
          card.hidden = true;
          reposition();
          return;
        }
        card.setAttribute('data-atlas-diff-change', item.change);
        var top = element('div', 'atlas-diff-card-head');
        top.appendChild(element('span', 'atlas-diff-card-title', text('thisChange', 'This change') + (item.kind === 'connection' ? ' · ' + text('connections', 'Connections') : '')));
        top.appendChild(pill(item.change));
        if (item.renamedFrom) top.appendChild(element('small', 'atlas-diff-muted', text('renamedFrom', 'was {id}').replace('{id}', item.renamedFrom)));
        card.appendChild(top);
        (item.fields || []).forEach(function (field) {
          if (field.field === 'id' && item.renamedFrom) return;
          card.appendChild(renderField(field, item));
        });
        var docs = (item.bodies || []).filter(function (doc) { return doc.change === 'added' || doc.change === 'renamed' || doc.change === 'removed' || doc.detached; });
        if (docs.length) {
          var docRow = element('div', 'atlas-diff-field');
          docRow.appendChild(element('span', 'atlas-diff-field-name', text('bodies', 'Documents')));
          var docValue = element('div', 'atlas-diff-field-value');
          docs.forEach(function (doc) {
            var line = element('div', 'atlas-diff-list-line');
            line.appendChild(pill(doc.change === 'removed' || doc.detached ? 'removed' : doc.change));
            line.appendChild(element('code', '', doc.path));
            if (doc.fromPath) line.appendChild(element('small', 'atlas-diff-muted', ' ' + text('bodyRenamed', 'Moved from {path}').replace('{path}', doc.fromPath)));
            docValue.appendChild(line);
          });
          docRow.appendChild(docValue);
          card.appendChild(docRow);
        }
        card.hidden = false;
        reposition();
      }
      function reposition() {
        if (Archify.focus.reposition) { try { Archify.focus.reposition(); } catch (_) {} }
      }
      var scheduled = false;
      function scheduleSync() {
        if (scheduled) return;
        scheduled = true;
        (window.requestAnimationFrame || window.setTimeout)(function () { scheduled = false; syncCard(); });
      }
      if (card && typeof MutationObserver === 'function') {
        var observer = new MutationObserver(scheduleSync);
        observer.observe(chip, { attributes: true, attributeFilter: ['hidden'] });
        if (svg) observer.observe(svg, { attributes: true, attributeFilter: ['data-relationship-pin-active', 'data-focus-active'] });
        var focusId = document.getElementById('focus-id');
        if (focusId) observer.observe(focusId, { childList: true, characterData: true, subtree: true });
      }
      syncCard();

      /* Reader drawer: Changes / Current for modified documents */
      var drawer = document.getElementById('atlas-reader');
      var drawerBody = document.getElementById('atlas-reader-body');
      var readerData = null;
      try { readerData = JSON.parse((document.getElementById('archify-atlas-reader-data') || {}).textContent || 'null'); } catch (_) {}
      function drawerBodies() {
        if (!drawer || !readerData) return [];
        var kind = drawer.getAttribute('data-atlas-kind');
        var id = drawer.getAttribute('data-atlas-id');
        var source = kind === 'relationship' ? readerData.relationships : readerData.nodes;
        var record = source && id && has.call(source, id) ? source[id] : null;
        return record && Array.isArray(record.bodies) ? record.bodies : [];
      }
      function setView(section, view) {
        var original = section.querySelector(':scope > .atlas-md:not(.atlas-diff-doc)');
        var diffView = section.querySelector(':scope > .atlas-diff-doc');
        if (!original || !diffView) return;
        var showDiff = view === 'diff';
        diffView.hidden = !showDiff;
        original.hidden = showDiff;
        Array.prototype.forEach.call(section.querySelectorAll('.atlas-diff-switch button'), function (button) {
          var pressed = button.getAttribute('data-atlas-diff-view') === view;
          button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        });
      }
      function decorateDrawer() {
        if (!drawer || drawer.hidden || !drawerBody) return;
        var list = drawerBodies();
        Array.prototype.forEach.call(drawerBody.querySelectorAll(':scope > .atlas-reader-section'), function (section, index) {
          if (section.getAttribute('data-atlas-diff-ready')) return;
          section.setAttribute('data-atlas-diff-ready', 'true');
          var bodyInfo = list[index];
          var change = bodyInfo && has.call(bodies, bodyInfo.path) ? bodies[bodyInfo.path] : null;
          if (!change) return;
          section.setAttribute('data-atlas-diff-path', bodyInfo.path);
          section.setAttribute('data-atlas-diff-change', change.change);
          var original = section.querySelector(':scope > .atlas-md:not(.atlas-diff-doc)');
          var bar = element('div', 'atlas-diff-doc-bar');
          bar.appendChild(pill(change.change));
          if (change.change === 'added') bar.appendChild(element('span', 'atlas-diff-muted', text('bodyAdded', 'New document')));
          if (change.fromPath) bar.appendChild(element('span', 'atlas-diff-muted', text('bodyRenamed', 'Moved from {path}').replace('{path}', change.fromPath)));
          if (typeof change.html === 'string') {
            var counts = element('span', 'atlas-diff-doc-counts');
            if (change.added) counts.appendChild(element('ins', '', '+' + change.added));
            if (change.removed) counts.appendChild(element('del', '', '−' + change.removed));
            if (!change.added && !change.removed) counts.appendChild(element('span', 'atlas-diff-muted', text('bodyUnchanged', 'Text unchanged')));
            bar.appendChild(counts);
            var switcher = element('div', 'atlas-diff-switch');
            switcher.setAttribute('role', 'group');
            [['diff', text('viewDiff', 'Changes')], ['current', text('viewCurrent', 'Current')]].forEach(function (pair) {
              var button = element('button', '', pair[1]);
              button.type = 'button';
              button.setAttribute('data-atlas-diff-view', pair[0]);
              switcher.appendChild(button);
            });
            bar.appendChild(switcher);
            var diffView = element('div', 'atlas-md atlas-diff-doc');
            // Escaped at build time (markdown.mjs + text-diff.mjs); only class
            // attributes, line spans and <details> folds are added there.
            diffView.innerHTML = change.html;
            if (original) section.insertBefore(diffView, original);
            else section.appendChild(diffView);
            section.insertBefore(bar, diffView);
            setView(section, 'diff');
          } else if (original) {
            section.insertBefore(bar, original);
            if (change.change === 'added') original.classList.add('atlas-diff-doc-added');
          }
        });
      }
      function openBody(bodyPath, attempt) {
        if (!Archify.atlasReader) return;
        if (!Archify.atlasReader.isOpen() || drawerBodies().every(function (body) { return body.path !== bodyPath; })) {
          if (Archify.atlasReader.isOpen()) Archify.atlasReader.close({ restoreFocus: false });
          if (!Archify.atlasReader.open()) {
            // The Passport may not have caught up with the new focus yet.
            if ((attempt || 0) < 8) window.setTimeout(function () { openBody(bodyPath, (attempt || 0) + 1); }, 60);
            return;
          }
        }
        decorateDrawer();
        var target = drawerBody && drawerBody.querySelector('.atlas-reader-section[data-atlas-diff-path="' + cssEscape(bodyPath) + '"]');
        if (!target) {
          var list = drawerBodies();
          list.forEach(function (body, index) { if (!target && body.path === bodyPath) target = document.getElementById('atlas-reader-section-' + index); });
        }
        if (target) {
          setView(target, 'diff');
          try { target.scrollIntoView({ block: 'start' }); } catch (_) {}
        }
      }
      if (drawer && typeof MutationObserver === 'function') {
        new MutationObserver(function () { decorateDrawer(); }).observe(drawer, { attributes: true, attributeFilter: ['hidden', 'data-atlas-id'] });
        if (drawerBody) new MutationObserver(function () { decorateDrawer(); }).observe(drawerBody, { childList: true });
      }

      /* Clicks: panel rows, card document buttons, view switch.
         Window capture, before the Passport's outside-click handling. */
      window.addEventListener('click', function (event) {
        var target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        var viewButton = target.closest('.atlas-diff-switch button[data-atlas-diff-view]');
        if (viewButton && drawer && drawer.contains(viewButton)) {
          var section = viewButton.closest('.atlas-reader-section');
          if (section) setView(section, viewButton.getAttribute('data-atlas-diff-view'));
          return;
        }
        var trigger = target.closest('[data-atlas-diff-id]');
        if (!trigger || !((panel && panel.contains(trigger)) || (card && card.contains(trigger)))) return;
        event.preventDefault();
        event.stopPropagation();
        var kind = trigger.getAttribute('data-atlas-diff-kind');
        var id = trigger.getAttribute('data-atlas-diff-id');
        var item = kind === 'component' ? nodeItems[id] : edgeItems[id];
        var bodyPath = trigger.getAttribute('data-atlas-diff-body');
        if (card && card.contains(trigger) && bodyPath) { openBody(bodyPath, 0); return; }
        if (focusItem(item, bodyPath) && panel && panel.contains(trigger)) {
          // Show the focused item and its Passport instead of the list.
          panel.open = false;
          var stage = document.querySelector('.diagram-container');
          if (stage && typeof stage.scrollIntoView === 'function') { try { stage.scrollIntoView({ block: 'start' }); } catch (_) {} }
        }
      }, true);

      /* Deep links: #focus=<id>&atlas-diff=body:<path> (or #relation=…). */
      function followHash() {
        var params;
        try { params = new URLSearchParams(location.hash.replace(/^#/, '')); } catch (_) { return; }
        var value = params.get('atlas-diff') || '';
        if (value.indexOf('body:') === 0) {
          var bodyPath = value.slice(5);
          window.setTimeout(function () { openBody(bodyPath, 0); }, 0);
        } else if (value === 'panel' && panel) panel.open = true;
      }
      window.addEventListener('hashchange', followHash);
      followHash();

      Archify.atlasDiff = {
        summary: function () { return summary; },
        page: function () { return page; },
        item: function (kind, id) { return kind === 'component' ? nodeItems[id] || null : edgeItems[id] || null; },
        openBody: function (bodyPath) { openBody(bodyPath, 0); }
      };
    })();
