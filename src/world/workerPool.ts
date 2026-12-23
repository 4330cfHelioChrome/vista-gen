import type { TileMesh, TileRequest } from './tileBuilder.ts';

interface Job { id: number; req: TileRequest; priority: number; resolve: (d: TileMesh) => void; cancelled: boolean }

/**
 * A small pool of Web Workers. Jobs wait in a priority queue (closest tiles first)
 * and can be cancelled while queued, e.g. when the camera moved away.
 */
export class WorkerPool {
  private workers: Worker[] = [];
  private load = new Map<Worker, number>();
  /** Jobs per worker at a time; more than one lets a worker build while others download. */
  slots = 1;
  private queue: Job[] = [];
  private running = new Map<number, Job>();
  private nextId = 1;

  constructor(count = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1))) {
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ id: number; data: TileMesh }>) => {
        const job = this.running.get(e.data.id);
        this.running.delete(e.data.id);
        this.load.set(w, this.load.get(w)! - 1);
        if (job && !job.cancelled) job.resolve(e.data.data);
        this.pump();
      };
      this.workers.push(w);
      this.load.set(w, 0);
    }
  }

  get size(): number { return this.workers.length; }
  get busy(): number { return this.running.size + this.queue.length; }

  submit(req: TileRequest, priority: number): { promise: Promise<TileMesh>; job: Job } {
    let job!: Job;
    const promise = new Promise<TileMesh>((resolve) => {
      job = { id: this.nextId++, req, priority, resolve, cancelled: false };
    });
    this.queue.push(job);
    return { promise, job };
  }

  cancel(job: Job): void {
    job.cancelled = true;
  }

  /** Re-sort and start as many jobs as there are idle workers. */
  pump(): void {
    this.queue = this.queue.filter((j) => !j.cancelled);
    this.queue.sort((a, b) => a.priority - b.priority);
    while (this.queue.length) {
      let w = this.workers[0];
      for (const o of this.workers) if (this.load.get(o)! < this.load.get(w)!) w = o;
      if (this.load.get(w)! >= this.slots) return;
      const job = this.queue.shift()!;
      this.load.set(w, this.load.get(w)! + 1);
      this.running.set(job.id, job);
      w.postMessage({ id: job.id, req: job.req });
    }
  }

  dispose(): void {
    this.workers.forEach((w) => w.terminate());
  }
}
