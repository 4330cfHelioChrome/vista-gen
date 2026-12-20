/// <reference lib="webworker" />
import { buildTile, type TileRequest } from './tileBuilder.ts';

/** Builds terrain tiles off the main thread. Buffers are transferred (zero-copy) back. */
self.onmessage = (e: MessageEvent<{ id: number; req: TileRequest }>) => {
  const { id, req } = e.data;
  const d = buildTile(req);
  (self as unknown as Worker).postMessage({ id, data: d }, [
    d.positions.buffer, d.normals.buffer, d.ground.buffer, d.rock.buffer, d.params.buffer, d.index.buffer, d.flora.buffer, d.grass.buffer,
  ] as Transferable[]);
};
