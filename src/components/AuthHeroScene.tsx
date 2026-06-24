import { useEffect, useRef, useState } from "react";

export default function AuthHeroScene() {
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

      const particles = 900;
      const positions = new Float32Array(particles * 3);
      const colors = new Float32Array(particles * 3);
      const colorA = new THREE.Color("#00B7FF");
      const colorB = new THREE.Color("#14f195");
      const colorC = new THREE.Color("#f39c12");

      for (let i = 0; i < particles; i += 1) {
        const angle = i * 0.09;
        const radius = 1.2 + Math.sin(i * 0.13) * 0.9 + (i % 21) * 0.045;
        positions[i * 3] = Math.cos(angle) * radius;
        positions[i * 3 + 1] = Math.sin(angle * 1.4) * radius * 0.56;
        positions[i * 3 + 2] = Math.sin(angle) * radius;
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

      const orb = new THREE.Points(geometry, material);
      scene.add(orb);

      const chart = new THREE.Group();
      const candleMaterial = new THREE.MeshBasicMaterial({ color: "#14f195", transparent: true, opacity: 0.82 });
      const redMaterial = new THREE.MeshBasicMaterial({ color: "#ff5c7a", transparent: true, opacity: 0.72 });
      for (let i = 0; i < 18; i += 1) {
        const up = i % 5 !== 0;
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(0.1, 0.28 + Math.sin(i) * 0.12, 0.1),
          up ? candleMaterial : redMaterial
        );
        body.position.set(-3.1 + i * 0.36, -2.2 + i * 0.055 + Math.sin(i * 0.7) * 0.28, 0.2);
        chart.add(body);
      }
      scene.add(chart);

      let frame = 0;
      const animate = () => {
        if (!active) return;
        frame = requestAnimationFrame(animate);
        orb.rotation.y += 0.0028;
        orb.rotation.x = Math.sin(Date.now() * 0.0003) * 0.12;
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
    <div ref={hostRef} className="relative h-[360px] min-h-[280px] overflow-hidden rounded-[32px] border border-[#00B7FF]/20 bg-[#06101d]/80 shadow-[0_30px_100px_rgba(0,183,255,.12)]">
      {disabled && (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(0,183,255,.32),transparent_34%),linear-gradient(135deg,rgba(20,241,149,.16),transparent_40%),#06101d]">
          <div className="absolute left-10 top-10 h-24 w-24 rounded-full border border-[#00B7FF]/30 shadow-[0_0_45px_rgba(0,183,255,.35)]" />
          <div className="absolute bottom-12 right-12 h-20 w-40 rounded-2xl border border-emerald-400/30 bg-emerald-400/10" />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-8 bottom-8 flex items-center justify-between rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-xs font-black uppercase tracking-[0.2em] text-[#00B7FF] backdrop-blur">
        <span>AI Signal Matrix</span>
        <span className="text-emerald-300">Live Risk Engine</span>
      </div>
    </div>
  );
}
