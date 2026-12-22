/// <reference lib="webworker" />
import { buildTile, type TileRequest } from './tileBuilder.ts';

/** Builds terrain tiles off the main thread. Buffers are transferred (zero-copy) back. */
self.onmessage = (e: MessageEvent<{ id: number; req: TileRequest }>) => {
  const { id, req } = e.data;
  const d = buildTile(req);
  const bufs = [d.base, d.positions, d.normals, d.ground, d.rock, d.params, d.patch, d.foliage, d.morph, d.index, d.waterPos, d.waterIndex, d.waterData, d.flora.runs, d.flora.matrix, d.flora.tint, d.flora.life, d.impostors, d.grass, d.flowers];
  (self as unknown as Worker).postMessage({ id, data: d }, bufs.map((b) => b.buffer) as Transferable[]);
};
