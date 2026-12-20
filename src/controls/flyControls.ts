import * as THREE from 'three';

/**
 * Free-flight camera (like spectator mode).
 * Mouse: click the view to capture the pointer, then move to look (Esc releases).
 * Without capture, drag with the left button to look.
 * Keys: WASD move, Space / E up, Q / Ctrl down, Shift = fast, wheel = base speed.
 */
export class FlyControls {
  yaw = 0;
  pitch = -0.1;
  speed = 60;
  readonly velocity = new THREE.Vector3();
  private keys = new Set<string>();
  private dragging = false;
  enabled = true;

  constructor(private camera: THREE.PerspectiveCamera, private dom: HTMLElement) {
    dom.addEventListener('click', () => {
      if (this.enabled && document.pointerLockElement !== dom) dom.requestPointerLock?.();
    });
    dom.addEventListener('mousedown', () => { this.dragging = true; });
    window.addEventListener('mouseup', () => { this.dragging = false; });
    window.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      if (document.pointerLockElement === dom || this.dragging) this.look(e.movementX, e.movementY);
    });
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      this.keys.add(e.code);
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.speed = THREE.MathUtils.clamp(this.speed * (e.deltaY > 0 ? 0.85 : 1.18), 2, 3000);
    }, { passive: false });

    // Touch: one finger looks, two fingers fly forward.
    let last: { x: number; y: number } | null = null;
    dom.addEventListener('touchstart', (e) => { const t = e.touches[0]; last = { x: t.clientX, y: t.clientY }; }, { passive: true });
    dom.addEventListener('touchmove', (e) => {
      const t = e.touches[0];
      if (last && e.touches.length === 1) this.look((t.clientX - last.x) * 2, (t.clientY - last.y) * 2);
      if (e.touches.length >= 2) this.keys.add('KeyW'); else this.keys.delete('KeyW');
      last = { x: t.clientX, y: t.clientY };
    }, { passive: true });
    dom.addEventListener('touchend', () => { last = null; this.keys.delete('KeyW'); });
  }

  private look(dx: number, dy: number): void {
    this.yaw -= dx * 0.0022;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0022, -1.55, 1.55);
  }

  get isLocked(): boolean { return document.pointerLockElement === this.dom; }

  update(dt: number, groundAt: (x: number, z: number) => number): void {
    const cam = this.camera;
    cam.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const wish = new THREE.Vector3();
    const k = this.keys;
    if (this.enabled) {
      if (k.has('KeyW') || k.has('ArrowUp')) wish.add(fwd);
      if (k.has('KeyS') || k.has('ArrowDown')) wish.sub(fwd);
      if (k.has('KeyD') || k.has('ArrowRight')) wish.add(right);
      if (k.has('KeyA') || k.has('ArrowLeft')) wish.sub(right);
      if (k.has('Space') || k.has('KeyE')) wish.y += 1;
      if (k.has('KeyQ') || k.has('ControlLeft')) wish.y -= 1;
    }
    if (wish.lengthSq() > 0) wish.normalize();
    const boost = k.has('ShiftLeft') || k.has('ShiftRight') ? 6 : 1;
    const target = wish.multiplyScalar(this.speed * boost);
    // Exponential smoothing gives a cinematic glide.
    this.velocity.lerp(target, 1 - Math.exp(-dt * 4));
    cam.position.addScaledVector(this.velocity, dt);
    const floor = Math.max(groundAt(cam.position.x, cam.position.z), 0) + 1.8;
    if (cam.position.y < floor) {
      cam.position.y = floor;
      if (this.velocity.y < 0) this.velocity.y = 0;
    }
  }
}
