/// <reference lib="webworker" />
import { buildTile, packTile, prepareTile, type TileRequest } from './tileBuilder.ts';

/** Builds terrain tiles off the main thread. Buffers are transferred (zero-copy) back. */
self.onmessage = async (e: MessageEvent<{ id: number; req: TileRequest }>) => {
  const { id, req } = e.data;
  const complete = await prepareTile(req);
  const d = packTile(buildTile(req));
  d.missing = !complete;
  const bufs = [d.base, d.positions, d.normals, d.ground, d.rock, d.patch, d.foliage, d.morph, d.waterPos, d.waterIndex, d.waterData, d.flora.runs, d.flora.matrix, d.flora.tint, d.flora.life, d.impostors, d.grass, d.flowers, ...(d.index ? [d.index] : [])];
  (self as unknown as Worker).postMessage({ id, data: d }, bufs.map((b) => b.buffer) as Transferable[]);
};
