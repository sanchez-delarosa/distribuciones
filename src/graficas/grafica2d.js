// Gráfica 2D en Canvas: muestra la fmp/fdp o la FDA y responde al ratón.
// Soporta ejes fijos por defecto (para apreciar estiramientos, compresiones y traslaciones)
// y modo auto-escala opcional, con muestreo sobre la ventana visible y recorte limpio.

import { muestrear, marcas, fmt } from '../mate/muestreo.js';
import { COLOR_TIPO } from '../grafo/mapa.js';
import { temaActual } from '../ui/temas.js';

/** Calcula una ventana inicial [xmin, xmax, ymax] con margen cómodo para fijar ejes. */
function calcularVentanaFija(d, p) {
  const m = muestrear(d, p);
  const discreta = d.tipo === 'discreta';
  const [ra, rb] = (d.calc.rangoGrafica ?? d.calc.rango)(p);

  let xmin = m.xs[0];
  let xmax = m.xs[m.xs.length - 1];

  if (discreta) {
    // Si el soporte es finito y razonable (p. ej. Binomial, Hipergeométrica, Uniforme discreta),
    // mostramos el soporte completo desde el inicio.
    if (rb - ra <= 80) {
      xmin = Math.min(xmin, Math.ceil(ra));
      xmax = Math.max(xmax, Math.floor(rb));
    } else {
      const span = Math.max(xmax - xmin, 4);
      xmax = Math.ceil(xmax + span * 0.35);
    }
    xmin -= 0.6;
    xmax += 0.6;
  } else {
    const span = Math.max(xmax - xmin, 1);
    const acotada01 = Math.abs(ra) < 1e-9 && Math.abs(rb - 1) < 1e-9;
    if (acotada01) {
      xmin = 0;
      xmax = 1;
    } else {
      const tieneNegativos = d.parametros.some((q) => q.min < 0);
      if (xmin < 0 || tieneNegativos) {
        xmin = xmin - span * 0.28;
        xmax = xmax + span * 0.28;
      } else {
        xmin = xmin <= span * 0.12 ? 0 : Math.max(0, xmin - span * 0.15);
        xmax = xmax + span * 0.35;
      }
    }
  }

  if (xmin === xmax) {
    xmin -= 1;
    xmax += 1;
  }

  const maxY = Math.max(m.max, 1e-6);
  const ymax = discreta ? Math.min(1.05, Math.max(maxY * 1.55, 0.35)) : maxY * 1.65;
  return { xmin, xmax, ymax };
}

/** Evalúa fdp/fmp y FDA exactamente sobre la ventana visible [xmin, xmax]. */
function muestrearEnVentana(d, p, xmin, xmax) {
  const discreta = d.tipo === 'discreta';
  if (discreta) {
    const kMin = Math.ceil(xmin);
    const kMax = Math.floor(xmax);
    const paso = Math.max(1, Math.ceil((kMax - kMin + 1) / 1000));
    const xs = [];
    const ys = [];
    const fda = [];
    const [ra] = d.calc.rango(p);
    const inicioSoporte = Math.ceil(ra);
    let acum = 0;
    // Acumulamos masa previa a kMin si el soporte empieza antes de la ventana visible.
    if (inicioSoporte < kMin) {
      const limPrev = Math.min(kMin - 1, inicioSoporte + 5000);
      for (let k = inicioSoporte; k <= limPrev; k++) acum += d.calc.densidad(k, p);
    }
    for (let k = kMin; k <= kMax; k += paso) {
      const y = d.calc.densidad(k, p);
      if (paso === 1) {
        acum += y;
      } else {
        for (let j = k; j < Math.min(k + paso, kMax + 1); j++) acum += d.calc.densidad(j, p);
      }
      xs.push(k);
      ys.push(y);
      fda.push(Math.min(acum, 1));
    }
    return { discreta: true, xs, ys, fda };
  }

  // Continua: evaluamos f(x) directamente en la ventana y obtenemos F(x) interpolando
  // la muestra completa (para conservar precisión si parte de la masa sale por la izquierda).
  const ref = muestrear(d, p);
  const n = 500;
  const xs = new Array(n + 1);
  const ys = new Array(n + 1);
  const fda = new Array(n + 1);
  let j = 0;
  const rxs = ref.xs;
  const rfda = ref.fda;
  const rLen = rxs.length;

  for (let i = 0; i <= n; i++) {
    const x = xmin + ((xmax - xmin) * i) / n;
    xs[i] = x;
    ys[i] = d.calc.densidad(x, p);

    if (rLen === 0 || x <= rxs[0]) {
      fda[i] = 0;
    } else if (x >= rxs[rLen - 1]) {
      fda[i] = rfda[rLen - 1];
    } else {
      while (j < rLen - 2 && rxs[j + 1] < x) j++;
      const dx = rxs[j + 1] - rxs[j] || 1;
      const t = (x - rxs[j]) / dx;
      fda[i] = rfda[j] + (rfda[j + 1] - rfda[j]) * t;
    }
  }
  return { discreta: false, xs, ys, fda };
}

export class Grafica2D {
  /** @param {HTMLElement} contenedor */
  constructor(contenedor) {
    this.c = contenedor;
    this.modo = 'densidad'; // 'densidad' | 'fda'
    this.ejesFijos = true;
    this.ventanaFija = null;
    this.dId = null;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lienzo-2d';
    this.lectura = document.createElement('div');
    this.lectura.className = 'lectura-2d';
    contenedor.append(this.canvas, this.lectura);

    this.cursorX = null;
    this.canvas.addEventListener('pointermove', (e) => {
      const r = this.canvas.getBoundingClientRect();
      this.cursorX = e.clientX - r.left;
      this.dibujar();
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.cursorX = null;
      this.lectura.textContent = '';
      this.dibujar();
    });

    this.alTema = () => this.dibujar();
    window.addEventListener('cambio-tema', this.alTema);
    this.ro = new ResizeObserver(() => this.dibujar());
    this.ro.observe(contenedor);
  }

  setEjesFijos(activo) {
    this.ejesFijos = activo;
    if (activo && this.d && this.p) {
      // Al reactivar ejes fijos, reencuadramos alrededor de los parámetros actuales.
      this.ventanaFija = calcularVentanaFija(this.d, this.p);
      this.muestra = muestrearEnVentana(this.d, this.p, this.ventanaFija.xmin, this.ventanaFija.xmax);
    } else if (this.d && this.p) {
      this.muestra = muestrear(this.d, this.p);
    }
    this.dibujar();
  }

  actualizar(d, p, modo = this.modo) {
    const cambioDist = this.dId !== d.id;
    this.dId = d.id;
    this.d = d;
    this.p = { ...p };
    this.modo = modo;

    if (cambioDist || !this.ventanaFija) {
      this.ventanaFija = calcularVentanaFija(d, p);
    }

    if (this.ejesFijos) {
      this.muestra = muestrearEnVentana(d, p, this.ventanaFija.xmin, this.ventanaFija.xmax);
    } else {
      this.muestra = muestrear(d, p);
    }
    this.dibujar();
  }

  dibujar() {
    if (!this.muestra) return;
    const w = this.c.clientWidth || 320;
    const h = 210;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.height = h + 'px';
    const g = this.canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const { xs, ys, fda, discreta } = this.muestra;
    const serie = this.modo === 'fda' ? fda : ys;
    const pad = { izq: 44, der: 14, arr: 14, aba: 28 };
    const pw = w - pad.izq - pad.der;
    const ph = h - pad.arr - pad.aba;

    let xmin;
    let xmax;
    let ymax;
    if (this.ejesFijos && this.ventanaFija) {
      xmin = this.ventanaFija.xmin;
      xmax = this.ventanaFija.xmax;
      ymax = this.modo === 'fda' ? 1 : this.ventanaFija.ymax;
    } else {
      xmin = xs[0];
      xmax = xs[xs.length - 1];
      if (xmin === xmax) {
        xmin -= 1;
        xmax += 1;
      } else if (discreta) {
        xmin -= 0.6;
        xmax += 0.6;
      }
      ymax = this.modo === 'fda' ? 1 : Math.max(...serie, 1e-6) * 1.12;
    }

    const ax = (x) => pad.izq + ((x - xmin) / (xmax - xmin)) * pw;
    const ay = (y) => pad.arr + ph - (y / ymax) * ph;

    // Retícula y marcas.
    const tema = temaActual();
    g.font = '11px system-ui, sans-serif';
    g.strokeStyle = tema.graficaReticula;
    g.fillStyle = tema.graficaTexto;
    g.lineWidth = 1;
    for (const v of marcas(0, ymax, 4)) {
      if (v > ymax + 1e-9) continue;
      const y = ay(v);
      g.beginPath();
      g.moveTo(pad.izq, y);
      g.lineTo(w - pad.der, y);
      g.stroke();
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillText(fmt(v, 3), pad.izq - 6, y);
    }
    const marcasX = discreta ? marcas(Math.ceil(xmin), Math.floor(xmax), 6) : marcas(xmin, xmax, 6);
    for (const v of marcasX) {
      if (v < xmin - 1e-9 || v > xmax + 1e-9) continue;
      const x = ax(v);
      g.beginPath();
      g.moveTo(x, pad.arr);
      g.lineTo(x, pad.arr + ph);
      g.stroke();
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.fillText(fmt(v, 2), x, pad.arr + ph + 6);
    }

    const color = COLOR_TIPO[this.d.tipo];
    const baseY = ay(0);

    // Recorte limpio al área de dibujo para que picos altos en ejes fijos no se salgan del lienzo.
    g.save();
    g.beginPath();
    g.rect(pad.izq, pad.arr, pw, ph + 1);
    g.clip();

    if (discreta && this.modo === 'densidad') {
      // Bastones (lollipop) para la función de masa de probabilidad.
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = xs.length > 40 ? 1.5 : 2.2;
      const r = xs.length > 45 ? 2.2 : 3.6;
      for (let i = 0; i < xs.length; i++) {
        const x = ax(xs[i]);
        const y = ay(serie[i]);
        g.beginPath();
        g.moveTo(x, baseY);
        g.lineTo(x, y);
        g.stroke();
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
      }
    } else if (discreta && this.modo === 'fda') {
      // Escalones para la FDA discreta.
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = 2;
      let yAnt = xs.length ? ay(Math.max(0, serie[0] - ys[0])) : ay(0);
      let xAnt = ax(xmin);
      for (let i = 0; i < xs.length; i++) {
        const x = ax(xs[i]);
        const y = ay(serie[i]);
        g.beginPath();
        g.moveTo(xAnt, yAnt);
        g.lineTo(x, yAnt);
        g.stroke();
        g.beginPath();
        g.arc(x, y, 2.8, 0, Math.PI * 2);
        g.fill();
        xAnt = x;
        yAnt = y;
      }
      g.beginPath();
      g.moveTo(xAnt, yAnt);
      g.lineTo(ax(xmax), yAnt);
      g.stroke();
    } else if (xs.length) {
      // Curva continua con relleno degradado.
      const grad = g.createLinearGradient(0, pad.arr, 0, baseY);
      grad.addColorStop(0, color + '55');
      grad.addColorStop(1, color + '05');
      g.beginPath();
      g.moveTo(ax(xs[0]), baseY);
      for (let i = 0; i < xs.length; i++) g.lineTo(ax(xs[i]), ay(serie[i]));
      g.lineTo(ax(xs[xs.length - 1]), baseY);
      g.closePath();
      g.fillStyle = grad;
      g.fill();

      g.beginPath();
      for (let i = 0; i < xs.length; i++) {
        const x = ax(xs[i]);
        const y = ay(serie[i]);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = color;
      g.lineWidth = 2.2;
      g.stroke();
    }

    // Línea vertical en la media (en modo densidad).
    const media = this.d.calc.media(this.p);
    if (this.modo === 'densidad' && Number.isFinite(media) && media >= xmin && media <= xmax) {
      const xm = ax(media);
      g.save();
      g.setLineDash([4, 4]);
      g.strokeStyle = tema.graficaMedia;
      g.beginPath();
      g.moveTo(xm, pad.arr);
      g.lineTo(xm, baseY);
      g.stroke();
      g.restore();
    }

    g.restore();

    // Lectura bajo el cursor.
    if (this.cursorX !== null && this.cursorX >= pad.izq && this.cursorX <= w - pad.der && xs.length) {
      const xMundo = xmin + ((this.cursorX - pad.izq) / pw) * (xmax - xmin);
      let mejor = 0;
      for (let i = 1; i < xs.length; i++) {
        if (Math.abs(xs[i] - xMundo) < Math.abs(xs[mejor] - xMundo)) mejor = i;
      }
      const x = xs[mejor];
      const y = serie[mejor];
      const px = ax(x);
      const py = Math.max(pad.arr, Math.min(baseY, ay(y)));
      g.fillStyle = tema.graficaPunto;
      g.beginPath();
      g.arc(px, py, 4.2, 0, Math.PI * 2);
      g.fill();
      const etq =
        this.modo === 'fda'
          ? `F(${fmt(x, 2)}) = ${fmt(y, 4)}`
          : discreta
            ? `P(X = ${x}) = ${fmt(y, 4)}`
            : `f(${fmt(x, 2)}) = ${fmt(y, 4)}`;
      this.lectura.textContent = etq;
    }
  }

  desmontar() {
    window.removeEventListener('cambio-tema', this.alTema);
    this.ro.disconnect();
  }
}
