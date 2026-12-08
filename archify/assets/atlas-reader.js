    /* Fork (atlas phase 1): Reader documents.
       Extends the Semantic Passport and the Direct Relationship Pin without
       changing them: it watches their public state (Archify.focus.active(),
       Archify.focus.relationship()) and adds one passport section plus a
       reading drawer. Content comes from one JSON block of build-time escaped
       HTML outside the SVG, so canonical exports never carry it. */
    (function () {
      if (typeof Archify === 'undefined' || !Archify.focus) return;
      var dataElement = document.getElementById('archify-atlas-reader-data');
      if (!dataElement) return;
      var data = null;
      try { data = JSON.parse(dataElement.textContent || 'null'); } catch (_) { data = null; }
      if (!data || typeof data !== 'object') return;
      var nodeDocs = data.nodes && typeof data.nodes === 'object' ? data.nodes : {};
      var relationshipDocs = data.relationships && typeof data.relationships === 'object' ? data.relationships : {};
      var labels = data.labels && typeof data.labels === 'object' ? data.labels : {};
      var has = Object.prototype.hasOwnProperty;
      function text(key, fallback) { return typeof labels[key] === 'string' ? labels[key] : fallback; }

      var evidence = null;
      var evidenceElement = document.getElementById('archify-source-evidence-data');
      if (evidenceElement) {
        try {
          var parsedEvidence = JSON.parse(evidenceElement.textContent || 'null');
          if (parsedEvidence && parsedEvidence.verified === true && parsedEvidence.repository) evidence = parsedEvidence;
        } catch (_) {}
      }

      var chip = document.getElementById('focus-chip');
      var svg = document.querySelector('.diagram-container svg');
      if (!chip || !svg) return;
      var anchor = document.getElementById('focus-evidence') || document.getElementById('focus-summary');
      if (!anchor || !anchor.parentNode) return;

      function element(tag, className, content) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (content != null) node.textContent = content;
        return node;
      }

      /* Passport section */
      var section = element('div', 'atlas-passport');
      section.id = 'atlas-passport';
      section.hidden = true;
      var relationshipBox = element('div', 'atlas-passport-relationship');
      relationshipBox.setAttribute('role', 'group');
      var relationshipEyebrow = element('span', 'atlas-passport-eyebrow', text('relationship', 'Relationship'));
      var relationshipRoute = element('strong', 'atlas-passport-route');
      relationshipRoute.id = 'atlas-passport-route';
      relationshipBox.setAttribute('aria-labelledby', relationshipRoute.id);
      var relationshipLabel = element('span', 'atlas-passport-label');
      var relationshipExplanation = element('div', 'atlas-passport-explanation');
      relationshipExplanation.tabIndex = 0;
      var relationshipEvidence = element('div', 'semantic-passport-evidence');
      var relationshipEvidenceHead = element('div', 'semantic-passport-evidence-head');
      relationshipEvidenceHead.appendChild(element('span', 'semantic-passport-evidence-status', text('verified', 'Verified sources')));
      var relationshipEvidenceLinks = element('div', 'semantic-passport-evidence-links');
      relationshipEvidence.appendChild(relationshipEvidenceHead);
      relationshipEvidence.appendChild(relationshipEvidenceLinks);
      relationshipBox.appendChild(relationshipEyebrow);
      relationshipBox.appendChild(relationshipRoute);
      relationshipBox.appendChild(relationshipLabel);
      relationshipBox.appendChild(relationshipExplanation);
      relationshipBox.appendChild(relationshipEvidence);
      var readButton = element('button', 'atlas-passport-read', text('read', 'Read full text'));
      readButton.type = 'button';
      readButton.id = 'atlas-passport-read';
      readButton.setAttribute('aria-haspopup', 'dialog');
      readButton.setAttribute('aria-controls', 'atlas-reader');
      section.appendChild(relationshipBox);
      section.appendChild(readButton);
      anchor.parentNode.insertBefore(section, anchor.nextSibling);

      /* Reading drawer */
      var drawer = document.getElementById('atlas-reader');
      var drawerEyebrow = document.getElementById('atlas-reader-eyebrow');
      var drawerTitle = document.getElementById('atlas-reader-title');
      var drawerToc = document.getElementById('atlas-reader-toc');
      var drawerBody = document.getElementById('atlas-reader-body');
      var drawerClose = document.getElementById('atlas-reader-close');
      if (!drawer || !drawerTitle || !drawerBody || !drawerClose) return;

      var current = null; // { kind, id, title, bodies }
      var stateKey = '';

      function nodeLabel(id) {
        var node = svg.querySelector('[data-node-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
        var value = node && node.getAttribute('data-node-label');
        return value ? String(value) : id;
      }
      function renderSources(sources) {
        relationshipEvidenceLinks.textContent = '';
        if (!evidence || !Array.isArray(sources) || !sources.length) {
          relationshipEvidence.hidden = true;
          return;
        }
        sources.forEach(function (source) {
          var link = document.createElement(source.href ? 'a' : 'div');
          link.className = 'semantic-passport-source';
          if (source.href && /^https?:\/\//i.test(source.href)) {
            link.href = source.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.referrerPolicy = 'no-referrer';
          }
          link.appendChild(element('strong', '', source.label || String(source.path).split('/').pop() || source.path));
          link.appendChild(element('code', '', source.line
            ? 'L' + source.line + (source.endLine && source.endLine !== source.line ? '–' + source.endLine : '') + (source.href ? ' ↗' : '')
            : ''));
          link.appendChild(element('small', '', source.path));
          relationshipEvidenceLinks.appendChild(link);
        });
        relationshipEvidence.hidden = false;
      }
      function renderExplanation(value) {
        relationshipExplanation.textContent = '';
        if (typeof value !== 'string' || !value.trim()) {
          relationshipExplanation.hidden = true;
          return;
        }
        value.split(/\n\s*\n/).forEach(function (paragraph) {
          if (paragraph.trim()) relationshipExplanation.appendChild(element('p', '', paragraph.trim()));
        });
        relationshipExplanation.hidden = false;
      }

      function resolveState() {
        var relationship = Archify.focus.relationship ? Archify.focus.relationship() : null;
        if (relationship) {
          var docs = relationship.id && has.call(relationshipDocs, relationship.id) ? relationshipDocs[relationship.id] : null;
          var sources = relationship.id && evidence && evidence.relationships && Array.isArray(evidence.relationships[relationship.id])
            ? evidence.relationships[relationship.id] : [];
          if (!docs && !sources.length) return { kind: 'none' };
          return { kind: 'relationship', id: relationship.id, record: relationship, docs: docs || {}, sources: sources };
        }
        var active = Archify.focus.active();
        if (typeof active === 'string' && has.call(nodeDocs, active)) return { kind: 'node', id: active, docs: nodeDocs[active] };
        return { kind: 'none' };
      }

      function sync() {
        if (chip.hidden) {
          if (stateKey !== 'hidden') { stateKey = 'hidden'; section.hidden = true; }
          return;
        }
        var state = resolveState();
        var key = state.kind + ':' + (state.id || '');
        if (key === stateKey) return;
        stateKey = key;
        if (state.kind === 'none') {
          section.hidden = true;
          current = null;
          reposition();
          return;
        }
        var bodies = Array.isArray(state.docs.bodies) ? state.docs.bodies : [];
        if (state.kind === 'relationship') {
          var fromLabel = nodeLabel(state.record.from);
          var toLabel = nodeLabel(state.record.to);
          relationshipRoute.textContent = fromLabel + ' → ' + toLabel;
          var labelValue = state.docs.label || '';
          relationshipLabel.textContent = labelValue;
          relationshipLabel.hidden = !labelValue;
          renderExplanation(state.docs.explanation);
          renderSources(state.sources);
          relationshipBox.hidden = false;
          current = { kind: 'relationship', id: state.id, title: fromLabel + ' → ' + toLabel + (labelValue ? ' · ' + labelValue : ''), bodies: bodies };
        } else {
          relationshipBox.hidden = true;
          current = { kind: 'node', id: state.id, title: nodeLabel(state.id), bodies: bodies };
        }
        readButton.hidden = !bodies.length;
        readButton.setAttribute('aria-label', text('readAria', 'Read the full document for {label}').replace('{label}', current.title));
        section.hidden = false;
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
      if (typeof MutationObserver === 'function') {
        var observer = new MutationObserver(scheduleSync);
        observer.observe(chip, { attributes: true, attributeFilter: ['hidden'] });
        observer.observe(svg, { attributes: true, attributeFilter: ['data-relationship-pin-active', 'data-focus-active'] });
        var focusId = document.getElementById('focus-id');
        if (focusId) observer.observe(focusId, { childList: true, characterData: true, subtree: true });
      }
      sync();

      /* Drawer behaviour */
      var returnFocus = null;
      function openReader() {
        if (!current || !current.bodies.length) return false;
        drawerEyebrow.textContent = current.kind === 'relationship' ? text('relationship', 'Relationship') : text('node', 'Component');
        drawerTitle.textContent = current.title;
        drawerBody.textContent = '';
        drawerToc.textContent = '';
        var multiple = current.bodies.length > 1;
        current.bodies.forEach(function (body, index) {
          var part = element('section', 'atlas-reader-section');
          part.id = 'atlas-reader-section-' + index;
          if (multiple || body.title) {
            part.appendChild(element('h2', 'atlas-reader-section-title', body.title || body.path));
          }
          var content = element('div', 'atlas-md');
          // Escaped at build time by renderers/shared/atlas/markdown.mjs.
          content.innerHTML = typeof body.html === 'string' ? body.html : '';
          part.appendChild(content);
          drawerBody.appendChild(part);
          if (multiple) {
            var jump = element('button', '', body.title || body.path);
            jump.type = 'button';
            jump.setAttribute('data-atlas-section', String(index));
            drawerToc.appendChild(jump);
          }
        });
        drawerToc.hidden = !multiple;
        returnFocus = document.activeElement;
        drawer.hidden = false;
        drawer.setAttribute('data-atlas-kind', current.kind);
        drawer.setAttribute('data-atlas-id', current.id);
        document.documentElement.setAttribute('data-atlas-reading', 'true');
        drawerBody.scrollTop = 0;
        try { drawerBody.focus({ preventScroll: true }); } catch (_) { drawerBody.focus(); }
        return true;
      }
      function closeReader(options) {
        if (drawer.hidden) return false;
        drawer.hidden = true;
        document.documentElement.removeAttribute('data-atlas-reading');
        if (!options || options.restoreFocus !== false) {
          var target = !readButton.hidden && !section.hidden && !chip.hidden ? readButton : returnFocus;
          if (target && typeof target.focus === 'function' && document.contains(target)) {
            try { target.focus({ preventScroll: true }); } catch (_) {}
          }
        }
        returnFocus = null;
        return true;
      }
      readButton.addEventListener('click', function (event) {
        event.stopPropagation();
        openReader();
      });
      function followLink(link) {
        var nodeId = link.getAttribute('data-atlas-node');
        var relationId = link.getAttribute('data-atlas-relation');
        // The drawer covers part of the stage: close it so the focused target
        // and its Passport (with its own reading entry) are visible.
        closeReader({ restoreFocus: false });
        if (nodeId) {
          Archify.focus.set(nodeId, { toggle: false });
          if (Archify.view && typeof Archify.view.reveal === 'function') {
            try { Archify.view.reveal([nodeId], { includeNeighbors: true, reason: 'focus' }); } catch (_) {}
          }
        } else if (relationId && Archify.focus.inspectRelationshipById) {
          Archify.focus.inspectRelationshipById(relationId, { toggle: false });
        }
        scheduleSync();
        window.setTimeout(function () {
          var target = !readButton.hidden && !section.hidden ? readButton : chip.querySelector('#btn-focus-clear');
          if (target && !chip.hidden) { try { target.focus({ preventScroll: true }); } catch (_) {} }
        }, 0);
      }
      // Window capture runs before the viewer's document-level listeners, so
      // reading never counts as an outside dismissal of the Passport and
      // keyboard shortcuts do not fire while the drawer has focus.
      window.addEventListener('click', function (event) {
        var target = event.target;
        if (!target || typeof target.closest !== 'function' || !drawer.contains(target)) return;
        event.stopPropagation();
        if (target.closest('#atlas-reader-close')) {
          closeReader();
          return;
        }
        var jump = target.closest('[data-atlas-section]');
        if (jump) {
          var sectionElement = document.getElementById('atlas-reader-section-' + jump.getAttribute('data-atlas-section'));
          if (sectionElement) sectionElement.scrollIntoView({ block: 'start' });
          return;
        }
        var link = target.closest('a[data-atlas-node], a[data-atlas-relation]');
        if (link) {
          event.preventDefault();
          followLink(link);
        }
      }, true);
      window.addEventListener('keydown', function (event) {
        if (drawer.hidden) return;
        var inside = drawer.contains(event.target);
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeReader();
          return;
        }
        if (inside) {
          // Enter/Space on in-diagram links are handled as clicks.
          if ((event.key === 'Enter') && event.target.matches && event.target.matches('a[data-atlas-node], a[data-atlas-relation]')) {
            event.preventDefault();
            followLink(event.target);
          }
          event.stopPropagation();
        }
      }, true);
      window.addEventListener('pointerdown', function (event) {
        if (!drawer.hidden && drawer.contains(event.target)) event.stopPropagation();
      }, true);

      Archify.atlasReader = {
        open: openReader,
        close: closeReader,
        isOpen: function () { return !drawer.hidden; },
        current: function () { return current ? { kind: current.kind, id: current.id, bodies: current.bodies.length } : null; },
        documents: function () { return { nodes: Object.keys(nodeDocs), relationships: Object.keys(relationshipDocs) }; }
      };
    })();
