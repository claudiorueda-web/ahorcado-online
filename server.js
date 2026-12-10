'use strict';
// Ahorcado de preguntas — servidor para 2 jugadores en línea.
// Sin dependencias: Node puro + Server-Sent Events.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const PUERTO = Number(process.env.PORT) || 3000;
const MAX_FALLOS = 3;

// Retos para quien pierde la ronda. Suben de tono con las rondas.
const RETOS = [
  [ // rondas 1–2: ligeros y divertidos
    'Cuenta un recuerdo de ustedes que te dé risa',
    'Manda la última foto de tu galería, sin trampa',
    'Manda el último sticker que usaste',
    'Confiesa qué pensaste la primera vez que se vieron',
    'Pon la canción que te recuerda a ustedes',
  ],
  [ // rondas 3–4: nostalgia con chispa
    'Manda una selfie ahorita, como estés',
    'Confiesa la última vez que pensaste en ustedes',
    'Cuenta qué es lo que más extrañas de lo que tenían',
    'Ponle un apodo nuevo y explica por qué',
    'Dile algo bonito sin que suene cursi',
  ],
  [ // rondas 5–6: coquetos
    'Dile qué es lo que más te gusta de cómo se ve',
    'Confiesa si alguna vez has soñado con ustedes',
    'Describe su cita perfecta en una frase',
    'Dile algo que te daría pena decirle en persona',
    'Manda una selfie que normalmente no mandarías',
  ],
  [ // ronda 7 en adelante: pícaros
    'Confiesa qué harías si estuviera ahí ahorita',
    'Dile dónde le darías un beso',
    'Manda un audio diciendo su nombre bajito',
    'Confiesa qué se te antoja hacer en su próxima cita',
    'La siguiente pregunta la hace quien ganó… y tiene que ser atrevida',
  ],
];

// Quien usó "Paso" recibe su siguiente reto del nivel más alto.
function elegirReto(sala, para) {
  const jugador = sala.jugadores[para];
  let indice = Math.min(RETOS.length - 1, Math.floor((sala.numRonda - 1) / 2));
  if (jugador.debePicante) { indice = RETOS.length - 1; jugador.debePicante = false; }
  let nivel = RETOS[indice];
  // Privilegio del anfitrión: a Claudio nunca le tocan selfies.
  const nombre = jugador.nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
  if (nombre === 'CLAUDIO') nivel = nivel.filter((t) => !/selfie/i.test(t));
  const libres = nivel.filter((t) => !sala.retosUsados.has(t));
  const lista = libres.length ? libres : nivel;
  const texto = lista[crypto.randomInt(lista.length)];
  sala.retosUsados.add(texto);
  return texto;
}
const INACTIVIDAD_MS = 3 * 60 * 60 * 1000; // se borra una sala tras 3 h sin uso
const HTML = path.join(__dirname, 'public', 'index.html');
// Clave que solo se entrega cuando los dos jugadores marcan lo mismo (variable de entorno o archivo local).
const CLAVE_DOS = process.env.CLAVE_DOS
  || (fs.existsSync(path.join(__dirname, 'clave-dos.txt')) ? fs.readFileSync(path.join(__dirname, 'clave-dos.txt'), 'utf8').trim() : '');

const salas = new Map();

// ---------- utilidades ----------
const nuevoId = () => crypto.randomBytes(12).toString('hex');

function nuevoCodigo() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do {
    c = Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join('');
  } while (salas.has(c));
  return c;
}

// Letra "base": mayúscula y sin acentos (la Ñ se respeta).
function base(ch) {
  const c = ch.toLocaleUpperCase('es');
  if (c === 'Ñ') return 'Ñ';
  return c.normalize('NFD').replace(/[̀-ͯ]/g, '');
}
// Letras y números se adivinan; un número fallado cuenta doble.
const esLetra = (ch) => /^[A-ZÑ0-9]$/.test(base(ch));
const esNumero = (ch) => /^[0-9]$/.test(ch);
const limpiar = (t, max) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const comparable = (t) => [...t].filter(esLetra).map(base).join('');
const letrasDe = (t) => new Set([...t].filter(esLetra).map(base));

// ---------- lógica del juego ----------
function nuevaRonda(sala) {
  sala.numRonda++;
  sala.ronda = { estado: 'preguntando', pregunta: '', respuesta: '', letras: [], fallos: 0 };
}

// Termómetro compartido (0–100): sube jugando, cumpliendo retos y con el ♡ de los dos.
const subirCalor = (sala, n) => { sala.calor = Math.min(100, (sala.calor || 0) + n); };

const terminada = (r) => r && (r.estado === 'ganada' || r.estado === 'perdida');

function revisar(sala) {
  const r = sala.ronda;
  if (r.estado !== 'adivinando') return;
  const objetivo = letrasDe(r.respuesta);
  const completa = [...objetivo].every((l) => r.letras.includes(l));
  if (completa) r.estado = 'ganada';
  else if (r.fallos >= MAX_FALLOS) r.estado = 'perdida';
  else return;

  const pregunta = sala.jugadores[sala.turno];
  const responde = sala.jugadores[1 - sala.turno];
  (r.estado === 'ganada' ? pregunta : responde).puntos++;
  subirCalor(sala, 10); // cada ronda jugada calienta el termómetro
  // El reto solo sale si quien adivinaba se ahorcó.
  if (r.estado === 'perdida') {
    const para = sala.turno;
    const picante = !!sala.jugadores[para].debePicante;
    r.reto = { para, texto: elegirReto(sala, para), picante, pasado: false };
  }
  sala.historial.push({
    quien: pregunta.nombre,
    pregunta: r.pregunta,
    respuesta: r.respuesta,
    adivinada: r.estado === 'ganada',
  });
}

function accion(sala, jugadorId, d) {
  const yo = sala.jugadores.findIndex((j) => j.id === jugadorId);
  if (yo < 0) return 'No perteneces a esta sala';
  const r = sala.ronda;
  if (!r) return 'Espera a que entre el otro jugador';
  const soyQuienPregunta = yo === sala.turno;
  let t;

  // Marca privada: el otro nunca sabe si la pusiste, salvo que los dos la pongan.
  if (d.tipo === 'marca') {
    if (!sala.coinciden) sala.jugadores[yo].marca = !!d.valor;
    if (!sala.coinciden && sala.jugadores.every((j) => j.marca)) { sala.coinciden = true; subirCalor(sala, 15); }
    return null;
  }

  // Reto cumplido: lo marca quien lo tenía que hacer.
  if (d.tipo === 'cumplido') {
    if (!terminada(r) || !r.reto || r.reto.para !== yo) return 'Ese reto no es tuyo';
    if (r.reto.cumplido || r.reto.pasado) return null;
    r.reto.cumplido = true;
    subirCalor(sala, 10);
    // Cumplir un reto es la única forma de ganar el grillo mágico (uno a la vez).
    if (!sala.jugadores[yo].grillo) { sala.jugadores[yo].grillo = true; r.reto.grillo = true; }
    return null;
  }

  // "Paso": saltarse el reto a cambio de que el próximo sea picante.
  if (d.tipo === 'paso') {
    if (!terminada(r) || !r.reto || r.reto.para !== yo) return 'Ese reto no es tuyo';
    if (r.reto.pasado || r.reto.cumplido) return null;
    r.reto.pasado = true;
    sala.jugadores[yo].debePicante = true;
    return null;
  }

  switch (d.tipo) {
    case 'pregunta':
      if (!soyQuienPregunta || r.estado !== 'preguntando') return 'No es tu turno';
      t = limpiar(d.texto, 140);
      if (t.length < 3) return 'Escribe una pregunta un poco más larga';
      r.pregunta = t;
      r.estado = 'respondiendo';
      break;

    case 'respuesta':
      if (soyQuienPregunta || r.estado !== 'respondiendo') return 'No es tu turno';
      t = limpiar(d.texto, 40);
      if (![...t].some(esLetra)) return 'La respuesta necesita al menos una letra o número';
      r.respuesta = t;
      r.estado = 'adivinando';
      break;

    case 'letra': {
      if (!soyQuienPregunta || r.estado !== 'adivinando') return 'No es tu turno';
      const l = base(String(d.letra || '').slice(0, 1));
      if (!/^[A-ZÑ0-9]$/.test(l)) return 'Letra no válida';
      if (r.letras.includes(l)) return null;
      r.letras.push(l);
      if (!letrasDe(r.respuesta).has(l)) r.fallos = Math.min(MAX_FALLOS, r.fallos + (esNumero(l) ? 2 : 1));
      revisar(sala);
      break;
    }

    // Grillo mágico: regala una letra que falta, una vez por ronda.
    case 'grillo': {
      if (!soyQuienPregunta || r.estado !== 'adivinando') return 'No es tu turno';
      if (!sala.jugadores[yo].grillo || r.grillo) return 'No tienes grillo';
      const faltan = [...letrasDe(r.respuesta)].filter((l) => !r.letras.includes(l));
      if (!faltan.length) return null;
      const l = faltan[crypto.randomInt(faltan.length)];
      r.letras.push(l);
      r.grillo = l;
      sala.jugadores[yo].grillo = false;
      revisar(sala);
      break;
    }

    case 'arriesgar':
      if (!soyQuienPregunta || r.estado !== 'adivinando') return 'No es tu turno';
      t = limpiar(d.texto, 60);
      if (!comparable(t)) return 'Escribe tu intento';
      if (comparable(t) === comparable(r.respuesta)) {
        for (const l of letrasDe(r.respuesta)) if (!r.letras.includes(l)) r.letras.push(l);
      } else {
        r.fallos++;
        r.ultimoIntento = t;
      }
      revisar(sala);
      break;

    case 'siguiente':
      if (!terminada(r)) return 'La ronda no ha terminado';
      sala.turno = 1 - sala.turno;
      nuevaRonda(sala);
      break;

    default:
      return 'Acción desconocida';
  }
  return null;
}

// Lo que ve cada jugador (a quien adivina nunca se le manda la respuesta).
function vista(sala, jugadorId) {
  const yo = sala.jugadores.findIndex((j) => j.id === jugadorId);
  const v = {
    codigo: sala.codigo,
    yo,
    numRonda: sala.numRonda,
    maxFallos: MAX_FALLOS,
    jugadores: sala.jugadores.map((j) => ({
      nombre: j.nombre,
      puntos: j.puntos,
      conectado: j.conexiones.size > 0,
    })),
    historial: sala.historial.slice(-6).reverse(),
    ronda: null,
    miMarca: !!sala.jugadores[yo]?.marca,
    calor: sala.calor || 0,
    miGrillo: !!sala.jugadores[yo]?.grillo,
    llave: sala.coinciden ? CLAVE_DOS : null,
  };
  const r = sala.ronda;
  if (!r) return v;

  const fin = terminada(r);
  const veTodo = fin || yo !== sala.turno;
  const objetivo = letrasDe(r.respuesta);
  v.ronda = {
    estado: r.estado,
    preguntador: sala.turno,
    pregunta: r.pregunta,
    fallos: r.fallos,
    ultimoIntento: r.ultimoIntento || null,
    grillo: r.grillo || null,
    reto: fin ? r.reto || null : null,
    letras: r.letras.map((l) => ({ l, ok: objetivo.has(l) })),
    respuesta: veTodo ? r.respuesta : null,
    mascara: r.respuesta
      ? [...r.respuesta].map((ch) => {
          if (!esLetra(ch)) return { c: ch, letra: false, abierta: true };
          const abierta = r.letras.includes(base(ch));
          return { c: abierta || veTodo ? ch.toLocaleUpperCase('es') : null, letra: true, abierta };
        })
      : [],
  };
  return v;
}

// ---------- tiempo real ----------
function difundir(sala) {
  sala.actividad = Date.now();
  for (const j of sala.jugadores) {
    const datos = `data: ${JSON.stringify(vista(sala, j.id))}\n\n`;
    for (const res of j.conexiones) res.write(datos);
  }
}

setInterval(() => {
  const ahora = Date.now();
  for (const [codigo, sala] of salas) {
    const alguien = sala.jugadores.some((j) => j.conexiones.size > 0);
    if (!alguien && ahora - sala.actividad > INACTIVIDAD_MS) {
      salas.delete(codigo);
      continue;
    }
    for (const j of sala.jugadores) for (const res of j.conexiones) res.write(': ping\n\n');
  }
}, 20000);

// ---------- HTTP ----------
function json(res, codigo, datos) {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(datos));
}

function leerJSON(req) {
  return new Promise((ok, mal) => {
    let cuerpo = '';
    req.on('data', (p) => {
      cuerpo += p;
      if (cuerpo.length > 10000) req.destroy();
    });
    req.on('end', () => {
      try { ok(JSON.parse(cuerpo || '{}')); } catch { mal(new Error('JSON inválido')); }
    });
    req.on('error', mal);
  });
}

function nuevoJugador(nombre) {
  return { id: nuevoId(), nombre: limpiar(nombre, 20) || 'Jugador', puntos: 0, marca: false, grillo: false, conexiones: new Set() };
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(HTML).pipe(res);
    }

    if (req.method === 'GET' && url.pathname === '/api/existe') {
      const sala = salas.get(String(url.searchParams.get('codigo') || '').toUpperCase());
      const existe = sala?.jugadores.some((j) => j.id === url.searchParams.get('jugador'));
      return json(res, existe ? 200 : 404, { existe: !!existe });
    }

    if (req.method === 'GET' && url.pathname === '/api/eventos') {
      const sala = salas.get(String(url.searchParams.get('codigo') || '').toUpperCase());
      const jugador = sala?.jugadores.find((j) => j.id === url.searchParams.get('jugador'));
      if (!jugador) return json(res, 404, { error: 'Sala no encontrada' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 2000\n\n');
      jugador.conexiones.add(res);
      difundir(sala);
      req.on('close', () => {
        jugador.conexiones.delete(res);
        difundir(sala);
      });
      return;
    }

    if (req.method === 'POST') {
      const d = await leerJSON(req);

      if (url.pathname === '/api/crear') {
        const jugador = nuevoJugador(d.nombre);
        const sala = {
          codigo: nuevoCodigo(), jugadores: [jugador], turno: 0, numRonda: 0,
          ronda: null, historial: [], retosUsados: new Set(), actividad: Date.now(),
        };
        salas.set(sala.codigo, sala);
        return json(res, 200, { codigo: sala.codigo, jugador: jugador.id });
      }

      if (url.pathname === '/api/unirse') {
        const sala = salas.get(limpiar(d.codigo, 8).toUpperCase());
        if (!sala) return json(res, 404, { error: 'Esa sala no existe. Revisa el código.' });
        if (sala.jugadores.length >= 2) return json(res, 409, { error: 'Esa sala ya tiene 2 jugadores.' });
        const jugador = nuevoJugador(d.nombre);
        sala.jugadores.push(jugador);
        nuevaRonda(sala);
        difundir(sala);
        return json(res, 200, { codigo: sala.codigo, jugador: jugador.id });
      }

      if (url.pathname === '/api/accion') {
        const sala = salas.get(limpiar(d.codigo, 8).toUpperCase());
        if (!sala) return json(res, 404, { error: 'La sala ya no existe' });
        const error = accion(sala, d.jugador, d);
        if (error) return json(res, 400, { error });
        difundir(sala);
        return json(res, 200, { ok: true });
      }
    }

    if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    json(res, 404, { error: 'No encontrado' });
  } catch (e) {
    json(res, 400, { error: e.message || 'Petición inválida' });
  }
});

servidor.listen(PUERTO, '0.0.0.0', () => {
  console.log(`\n  Ahorcado de preguntas listo\n`);
  console.log(`  En esta compu:     http://localhost:${PUERTO}`);
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const red of lista || []) {
      if (red.family === 'IPv4' && !red.internal) console.log(`  En tu misma red:   http://${red.address}:${PUERTO}`);
    }
  }
  console.log('');
});
