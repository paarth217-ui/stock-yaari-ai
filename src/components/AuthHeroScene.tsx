import { useEffect, useRef, useState } from "react";

export default function AuthHeroScene({ fullBleed = false }: { fullBleed?: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [disabled, setDisabled] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const lowEndDevice =
      window.matchMedia("(max-width: 900px)").matches ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      (navigator.hardwareConcurrency || 4) <= 2;

    if (lowEndDevice) {
      setDisabled(true);
      return;
    }

    let active = true;
    let cleanup = () => {};

    void import("three").then(THREE => {
      if (!active || !hostRef.current) return;

      const width = host.clientWidth || 640;
      const height = host.clientHeight || 360;
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(58, width / height, 0.1, 1000);
      camera.position.set(0, 0, 9);

      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
      renderer.setSize(width, height);
      renderer.domElement.setAttribute("aria-hidden", "true");
      host.appendChild(renderer.domElement);

      const particles = 620;
      const positions = new Float32Array(particles * 3);
      const colors = new Float32Array(particles * 3);
      const colorA = new THREE.Color("#00B7FF");
      const colorB = new THREE.Color("#14f195");
      const colorC = new THREE.Color("#f39c12");

      for (let i = 0; i < particles; i += 1) {
        const progress = i / particles;
        positions[i * 3] = -5.5 + progress * 11 + (Math.random() - 0.5) * 0.24;
        positions[i * 3 + 1] = -2.5 + progress * 4.2 + Math.sin(i * 0.12) * 0.5 + (Math.random() - 0.5) * 0.18;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 1.8;
        const color = i % 9 === 0 ? colorC : i % 3 === 0 ? colorB : colorA;
        colors[i * 3] = color.r;
        colors[i * 3 + 1] = color.g;
        colors[i * 3 + 2] = color.b;
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

      const material = new THREE.PointsMaterial({
        size: 0.035,
        vertexColors: true,
        transparent: true,
        opacity: 0.86
      });

      const signalParticles = new THREE.Points(geometry, material);
      scene.add(signalParticles);

      const grid = new THREE.GridHelper(16, 28, "#0b5d78", "#0b2940");
      grid.rotation.x = Math.PI / 2;
      grid.position.z = -1.4;
      grid.material.transparent = true;
      grid.material.opacity = 0.22;
      scene.add(grid);

      const chart = new THREE.Group();
      const candleMaterial = new THREE.MeshBasicMaterial({ color: "#14f195", transparent: true, opacity: 0.82 });
      const redMaterial = new THREE.MeshBasicMaterial({ color: "#ff5c7a", transparent: true, opacity: 0.72 });
      for (let i = 0; i < 18; i += 1) {
        const up = i % 5 !== 0;
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(0.1, 0.28 + Math.sin(i) * 0.12, 0.1),
          up ? candleMaterial : redMaterial
        );
        body.position.set(-4.4 + i * 0.5, -1.9 + i * 0.11 + Math.sin(i * 0.7) * 0.28, 0.2);
        chart.add(body);
      }
      scene.add(chart);

      const pointer = { x: 0, y: 0 };
      const pointerTarget = { x: 0, y: 0 };
      const handlePointerMove = (event: PointerEvent) => {
        const bounds = host.getBoundingClientRect();
        pointerTarget.x = ((event.clientX - bounds.left) / Math.max(bounds.width, 1) - 0.5) * 2;
        pointerTarget.y = -((event.clientY - bounds.top) / Math.max(bounds.height, 1) - 0.5) * 2;
      };
      const handlePointerLeave = () => {
        pointerTarget.x = 0;
        pointerTarget.y = 0;
      };
      host.addEventListener("pointermove", handlePointerMove);
      host.addEventListener("pointerleave", handlePointerLeave);

      let frame = 0;
      const animate = () => {
        if (!active) return;
        frame = requestAnimationFrame(animate);
        pointer.x += (pointerTarget.x - pointer.x) * 0.045;
        pointer.y += (pointerTarget.y - pointer.y) * 0.045;
        camera.position.x = pointer.x * 0.22;
        camera.position.y = pointer.y * 0.16;
        camera.lookAt(0, 0, 0);
        signalParticles.position.x = Math.sin(Date.now() * 0.00025) * 0.08 + pointer.x * 0.08;
        signalParticles.rotation.z = Math.sin(Date.now() * 0.00018) * 0.025;
        chart.rotation.y = pointer.x * 0.035;
        chart.rotation.x = -pointer.y * 0.025;
        chart.position.y = Math.sin(Date.now() * 0.0012) * 0.06;
        renderer.render(scene, camera);
      };

      const resize = () => {
        if (!hostRef.current) return;
        const nextWidth = hostRef.current.clientWidth || width;
        const nextHeight = hostRef.current.clientHeight || height;
        camera.aspect = nextWidth / nextHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(nextWidth, nextHeight);
      };

      window.addEventListener("resize", resize);
      animate();

      cleanup = () => {
        cancelAnimationFrame(frame);
        window.removeEventListener("resize", resize);
        host.removeEventListener("pointermove", handlePointerMove);
        host.removeEventListener("pointerleave", handlePointerLeave);
        geometry.dispose();
        material.dispose();
        candleMaterial.dispose();
        redMaterial.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    }).catch(() => setDisabled(true));

    return () => {
      active = false;
      cleanup();
    };
  }, []);

  return (
    <div
      ref={hostRef}
      className={fullBleed
        ? "absolute inset-0 h-full overflow-hidden bg-[#06101d]/80"
        : "relative h-[360px] min-h-[280px] overflow-hidden rounded-lg border border-[#00c8ff]/20 bg-[#06101d]/80 shadow-[0_30px_100px_rgba(0,183,255,.12)]"}
    >
      {disabled && (
        <div className="absolute inset-0 bg-[#06101d]">
          <div className="absolute inset-0 bg-[linear-gradient(rgba(0,200,255,.05)_1px,transparent_1px),linear-gradient(90deg,rgba(0,200,255,.05)_1px,transparent_1px)] bg-[size:42px_42px]" />
          <div className="absolute bottom-[28%] left-[8%] right-[8%] h-px rotate-[-12deg] bg-gradient-to-r from-transparent via-[#00c8ff] to-[#00e5a8] shadow-[0_0_22px_rgba(0,200,255,.5)]" />
        </div>
      )}
      {!fullBleed && (
        <div className="pointer-events-none absolute inset-x-8 bottom-8 flex items-center justify-between rounded-lg border border-white/10 bg-black/20 px-4 py-3 text-xs font-black uppercase tracking-[0.2em] text-[#00B7FF] backdrop-blur">
          <span>AI Signal Matrix</span>
          <span className="text-emerald-300">Live Risk Engine</span>
        </div>
      )}
    </div>
  );
}
