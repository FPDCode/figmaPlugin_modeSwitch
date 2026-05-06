/// <reference types="@figma/plugin-typings" />

figma.showUI(__html__, { width: 320, height: 340, themeColors: true });

type OverrideSnapshot = { [nodeId: string]: { [field: string]: any } };

const HANDLED_FIELDS = new Set<string>([
  'name', 'visible', 'locked', 'opacity', 'characters',
  'fills', 'strokes', 'strokeWeight', 'effects',
  'cornerRadius', 'topLeftRadius', 'topRightRadius',
  'bottomLeftRadius', 'bottomRightRadius',
  'componentProperties', 'mainComponent',
]);

const SCALAR_FIELDS = [
  'name', 'visible', 'locked', 'opacity', 'strokeWeight',
  'cornerRadius', 'topLeftRadius', 'topRightRadius',
  'bottomLeftRadius', 'bottomRightRadius',
] as const;

const ARRAY_FIELDS = ['fills', 'strokes', 'effects'] as const;

async function captureOverrides(instance: InstanceNode): Promise<OverrideSnapshot> {
  const snap: OverrideSnapshot = {};
  for (const ov of instance.overrides) {
    const node = await figma.getNodeByIdAsync(ov.id);
    if (!node || node.removed) continue;
    snap[ov.id] = {};
    for (const field of ov.overriddenFields) {
      const f = field as string;
      if (!HANDLED_FIELDS.has(f)) continue;
      try {
        if (f === 'mainComponent' && node.type === 'INSTANCE') {
          const mc = await (node as InstanceNode).getMainComponentAsync();
          snap[ov.id][f] = mc?.id ?? null;
        } else if (f === 'componentProperties' && node.type === 'INSTANCE') {
          const cp = (node as InstanceNode).componentProperties;
          snap[ov.id][f] = Object.fromEntries(
            Object.entries(cp).map(([k, v]) => [k, (v as any).value])
          );
        } else if (f === 'characters' && node.type === 'TEXT') {
          snap[ov.id][f] = (node as TextNode).characters;
        } else {
          const value = (node as any)[f];
          if (value === undefined) continue;
          snap[ov.id][f] = JSON.parse(JSON.stringify(value));
        }
      } catch (err) {
        console.warn(`captureOverrides: failed to read "${f}" on ${ov.id}`, err);
      }
    }
  }
  return snap;
}

async function preloadFontsForTextNodes(ids: string[]): Promise<void> {
  const seen = new Set<string>();
  const loads: Promise<void>[] = [];
  for (const id of ids) {
    const n = await figma.getNodeByIdAsync(id);
    if (!n || n.removed || n.type !== 'TEXT') continue;
    const t = n as TextNode;
    if (t.hasMissingFont) continue;
    try {
      const fonts = t.getRangeAllFontNames(0, t.characters.length) as FontName[];
      for (const f of fonts) {
        const key = `${f.family}__${f.style}`;
        if (!seen.has(key)) {
          seen.add(key);
          loads.push(figma.loadFontAsync(f));
        }
      }
    } catch (err) {
      console.warn(`preloadFontsForTextNodes: failed on ${id}`, err);
    }
  }
  await Promise.all(loads);
}

async function restoreOverrides(snap: OverrideSnapshot): Promise<void> {
  await preloadFontsForTextNodes(Object.keys(snap));

  for (const [id, fields] of Object.entries(snap)) {
    const node = await figma.getNodeByIdAsync(id);
    if (!node || node.removed) continue;

    if ('mainComponent' in fields && node.type === 'INSTANCE' && fields.mainComponent) {
      try {
        const newMC = await figma.getNodeByIdAsync(fields.mainComponent);
        if (newMC && !newMC.removed && newMC.type === 'COMPONENT') {
          (node as InstanceNode).swapComponent(newMC as ComponentNode);
        }
      } catch (err) {
        console.warn(`restoreOverrides: swapComponent failed on ${id}`, err);
      }
    }

    if ('componentProperties' in fields && node.type === 'INSTANCE') {
      try {
        (node as InstanceNode).setProperties(fields.componentProperties);
      } catch (err) {
        console.warn(`restoreOverrides: setProperties failed on ${id}`, err);
      }
    }

    if ('characters' in fields && node.type === 'TEXT') {
      try {
        (node as TextNode).characters = fields.characters;
      } catch (err) {
        console.warn(`restoreOverrides: characters failed on ${id}`, err);
      }
    }

    for (const f of SCALAR_FIELDS) {
      if (f in fields) {
        try {
          (node as any)[f] = fields[f];
        } catch (err) {
          console.warn(`restoreOverrides: scalar "${f}" failed on ${id}`, err);
        }
      }
    }

    for (const f of ARRAY_FIELDS) {
      if (f in fields) {
        try {
          (node as any)[f] = fields[f];
        } catch (err) {
          console.warn(`restoreOverrides: array "${f}" failed on ${id}`, err);
        }
      }
    }
  }
}

function collectInstances(targets: readonly SceneNode[]): InstanceNode[] {
  const seen = new Set<string>();
  const out: InstanceNode[] = [];
  const push = (n: InstanceNode) => {
    if (!seen.has(n.id)) {
      seen.add(n.id);
      out.push(n);
    }
  };
  for (const t of targets) {
    if (t.type === 'INSTANCE') push(t as InstanceNode);
    if ('findAll' in t) {
      const nested = (t as ChildrenMixin).findAll(n => n.type === 'INSTANCE') as InstanceNode[];
      for (const inst of nested) push(inst);
    }
  }
  return out;
}

async function switchModeWithPreservation(
  collectionId: string,
  modeId: string,
  scope: 'selection' | 'page'
): Promise<void> {
  const collection = await figma.variables.getVariableCollectionByIdAsync(collectionId);
  if (!collection) {
    figma.notify('Collection not found');
    return;
  }

  const targets: SceneNode[] = scope === 'selection'
    ? [...figma.currentPage.selection]
    : [...figma.currentPage.children];

  if (!targets.length) {
    figma.notify(scope === 'selection' ? 'Nothing selected' : 'Page is empty');
    return;
  }

  const allInstances = collectInstances(targets);
  console.log(`Mode Switcher: collected ${allInstances.length} instance(s) in scope "${scope}"`);

  const snaps: OverrideSnapshot[] = [];
  for (const inst of allInstances) {
    try {
      snaps.push(await captureOverrides(inst));
    } catch (err) {
      console.warn(`captureOverrides failed on ${inst.id}`, err);
      snaps.push({});
    }
  }

  for (const t of targets) {
    if ('setExplicitVariableModeForCollection' in t) {
      try {
        (t as any).setExplicitVariableModeForCollection(collection, modeId);
      } catch (err) {
        console.warn(`setExplicitVariableModeForCollection failed on ${t.id}`, err);
      }
    }
  }

  for (const snap of snaps) {
    try {
      await restoreOverrides(snap);
    } catch (err) {
      console.warn('restoreOverrides failed for snapshot', err);
    }
  }

  const modeName = collection.modes.find(m => m.modeId === modeId)?.name ?? modeId;
  figma.notify(`Switched to "${modeName}" with overrides preserved.`);
}

figma.ui.onmessage = async (msg) => {
  if (msg.type === 'init') {
    try {
      const collections = await figma.variables.getLocalVariableCollectionsAsync();
      figma.ui.postMessage({
        type: 'collections',
        data: collections.map(c => ({
          id: c.id,
          name: c.name,
          modes: c.modes.map(m => ({ id: m.modeId, name: m.name })),
        })),
      });
    } catch (err) {
      console.warn('init failed', err);
      figma.ui.postMessage({ type: 'collections', data: [] });
    }
  }

  if (msg.type === 'switch') {
    try {
      await switchModeWithPreservation(msg.collectionId, msg.modeId, msg.scope);
    } catch (err) {
      console.error('switch failed', err);
      figma.notify('Switch failed — see console for details.');
    }
    figma.ui.postMessage({ type: 'switch-done' });
  }
};
