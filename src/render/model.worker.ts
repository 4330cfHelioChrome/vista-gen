/// <reference lib="webworker" />
import { buildPlant } from './treeGen.ts';

/** Grows plant models off the main thread (one takes up to tens of milliseconds). */
self.onmessage = (e: MessageEvent<{ key: number; species: number; model: number; lod: number }>) => {
  const { key, species, model, lod } = e.data;
  const g = buildPlant(species, model, lod);
  const attributes = Object.entries(g.attributes).map(([name, a]) => ({ name, array: a.array as Float32Array, size: a.itemSize }));
  (self as unknown as Worker).postMessage({ key, attributes }, attributes.map((a) => a.array.buffer) as Transferable[]);
};
