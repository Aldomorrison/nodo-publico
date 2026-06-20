require('dotenv').config();
const express = require('express');
const fetch = require('node-fetch');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const TICKET = process.env.MERCADOPUBLICO_TICKET;

if (!TICKET) {
  console.error('Falta MERCADOPUBLICO_TICKET en el archivo .env');
  process.exit(1);
}

const BASE = 'https://api.mercadopublico.cl/servicios/v1/publico/licitaciones.json';

// formato ddmmaaaa que pide la API
function fechaParam(date) {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}${m}${y}`;
}

async function fetchConReintento(url, intentos = 5) {
  for (let i = 0; i < intentos; i++) {
    const res = await fetch(url);
    if (res.status !== 429) return res;
    const espera = 5000 * Math.pow(2, i); // 5s, 10s, 20s, 40s, 80s
    console.log(`429 recibido, reintentando en ${espera}ms...`);
    await sleep(espera);
  }
  throw new Error('La API sigue respondiendo 429 (rate limit) tras varios reintentos.');
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function getLicitacionesDelDia(date, estado = null) {
  const estadoParam = estado ? `&estado=${estado}` : '';
  const url = `${BASE}?fecha=${fechaParam(date)}${estadoParam}&ticket=${TICKET}`;
  const res = await fetchConReintento(url);
  if (!res.ok) throw new Error(`API respondió ${res.status} para ${url}`);
  const data = await res.json();
  // La API normalmente devuelve { Listado: [...] }
  return data.Listado || data.listado || [];
}

async function getDetalleLicitacion(codigo) {
  const url = `${BASE}?codigo=${codigo}&ticket=${TICKET}`;
  const res = await fetchConReintento(url);
  if (!res.ok) return null;
  const data = await res.json();
  const list = data.Listado || data.listado || [];
  return list[0] || null;
}

// Cache simple en memoria para no golpear la API en cada refresh de pantalla
let cache = { builtAt: 0, grafo: null };
const CACHE_MS = 10 * 60 * 1000; // 10 minutos

// --- Cache específico para el listado liviano (Estilo NegociosPublicos) ---
let listaCache = { builtAt: 0, fechaClave: '', items: [] };
const LISTA_CACHE_MS = 15 * 60 * 1000; // 15 minutos

function normalizar(s){
  return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Mapeo de CodigoEstado -> texto. Confirmado: 8=Adjudicada, 6=Cerrada.
// El resto son las etiquetas más probables según la documentación pública;
// si alguna sale mal etiquetada, lo corregimos en cuanto lo detectemos.
const ESTADO_LABELS = {
  5: 'Publicada',
  6: 'Cerrada',
  7: 'Desierta',
  8: 'Adjudicada',
  16: 'Revocada',
  18: 'Suspendida',
};
function labelEstado(codigo) {
  return ESTADO_LABELS[codigo] || `Estado ${codigo}`;
}

async function obtenerListaDelDia(forzar = false) {
  const hoy = new Date();
  const fechaClave = fechaParam(hoy);
  if (!forzar && listaCache.fechaClave === fechaClave && Date.now() - listaCache.builtAt < LISTA_CACHE_MS) {
    return listaCache.items;
  }
  const listado = await getLicitacionesDelDia(hoy);
  const items = listado.map(l => ({
    codigo: l.CodigoExterno,
    nombre: l.Nombre,
    codigoEstado: l.CodigoEstado,
    estado: labelEstado(l.CodigoEstado),
    fechaCierre: l.FechaCierre,
  }));
  listaCache = { builtAt: Date.now(), fechaClave, items };
  return items;
}

app.get('/api/lista', async (req, res) => {
  try {
    const forzar = req.query.refresh === '1';
    let items = await obtenerListaDelDia(forzar);

    const q = (req.query.q || '').trim();
    if (q) {
      const qn = normalizar(q);
      items = items.filter(i => normalizar(i.nombre).includes(qn));
    }

    const estado = (req.query.estado || '').trim();
    if (estado) {
      items = items.filter(i => normalizar(i.estado) === normalizar(estado));
    }

    const pagina = Math.max(Number(req.query.pagina) || 1, 1);
    const porPagina = Math.min(Number(req.query.porPagina) || 30, 100);
    const totalFiltrado = items.length;
    const inicio = (pagina - 1) * porPagina;
    const pageItems = items.slice(inicio, inicio + porPagina);

    // Conteos generales (sobre el listado completo del día, sin filtrar)
    const todos = await obtenerListaDelDia(false);
    const conteos = {};
    for (const it of todos) conteos[it.estado] = (conteos[it.estado] || 0) + 1;

    res.json({
      total: totalFiltrado,
      pagina, porPagina,
      items: pageItems,
      conteos,
      totalDia: todos.length,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/detalle', async (req, res) => {
  try {
    const codigo = req.query.codigo;
    if (!codigo) return res.status(400).json({ error: 'Falta el parámetro codigo' });
    const d = await getDetalleLicitacion(codigo);
    if (!d) return res.status(404).json({ error: 'No se encontró la licitación' });

    const items = (d.Items?.Listado || []).map(it => ({
      nombreProducto: it.NombreProducto,
      categoria: it.Categoria,
      cantidad: it.Cantidad,
      unidadMedida: it.UnidadMedida,
      adjudicacion: it.Adjudicacion ? {
        proveedor: it.Adjudicacion.NombreProveedor,
        rut: it.Adjudicacion.RutProveedor,
        montoUnitario: it.Adjudicacion.MontoUnitario,
        cantidad: it.Adjudicacion.Cantidad,
      } : null,
    }));

    res.json({
      codigo: d.CodigoExterno,
      nombre: d.Nombre,
      descripcion: d.Descripcion,
      estado: d.Estado,
      organismo: d.Comprador?.NombreOrganismo,
      unidad: d.Comprador?.NombreUnidad,
      region: d.Comprador?.RegionUnidad,
      comuna: d.Comprador?.ComunaUnidad,
      montoEstimado: d.MontoEstimado,
      moneda: d.Moneda,
      fechaCierre: d.Fechas?.FechaCierre,
      fechaPublicacion: d.Fechas?.FechaPublicacion,
      fechaAdjudicacion: d.Adjudicacion?.Fecha,
      numeroOferentes: d.Adjudicacion?.NumeroOferentes,
      urlActa: d.Adjudicacion?.UrlActa,
      items,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

async function construirGrafo({ muestra = 5, soloAdjudicadas = false, palabraClave = '' } = {}) {
  const nodes = new Map(); // id -> nodo
  const links = [];

  function upsertNode(id, data) {
    if (!nodes.has(id)) nodes.set(id, { id, total: 0, ...data });
    return nodes.get(id);
  }

  const hoy = new Date();
  let listado = [];

  if (palabraClave) {
    // Busca hacia atrás en varios días hasta juntar suficientes coincidencias
    const q = normalizar(palabraClave);
    const maxDias = 10;
    for (let i = 0; i < maxDias && listado.length < muestra; i++) {
      const fecha = new Date(hoy);
      fecha.setDate(fecha.getDate() - i);
      if (i > 0) await sleep(2000);
      const diaListado = await getLicitacionesDelDia(fecha, soloAdjudicadas ? 'adjudicada' : null);
      const coincidencias = diaListado.filter(l => normalizar(l.Nombre).includes(q));
      listado = listado.concat(coincidencias);
    }
  } else {
    listado = await getLicitacionesDelDia(hoy, soloAdjudicadas ? 'adjudicada' : null);
  }

  const codigos = listado.slice(0, muestra).map(l => l.CodigoExterno);

  for (let i = 0; i < codigos.length; i++) {
    const codigo = codigos[i];
    try {
      if (i > 0) await sleep(4000); // pacing propio, además del reintento ante 429
      const detalle = await getDetalleLicitacion(codigo);
      if (!detalle || !detalle.Comprador) continue;

      const orgId = `org_${detalle.Comprador.CodigoOrganismo || detalle.Comprador.NombreOrganismo}`;
      const orgName = detalle.Comprador.NombreOrganismo || 'Organismo sin nombre';
      const region = detalle.Comprador.RegionUnidad || null;
      upsertNode(orgId, { type: 'org', name: orgName, region });

      // Rubro: primer segmento de la categoría del primer ítem
      const primerItem = detalle.Items?.Listado?.[0];
      const categoriaCompleta = primerItem?.Categoria || 'Sin categorizar';
      const rubroName = categoriaCompleta.split('/')[0].trim();
      const rubroId = `rubro_${rubroName}`;
      upsertNode(rubroId, { type: 'rubro', name: rubroName });

      // Monto: MontoEstimado si existe; si no, suma de lo realmente adjudicado en los ítems.
      // Si no hay ninguno de los dos, NO se inventa un monto — se marca como "no informado".
      const itemsConAdjudicacion = (detalle.Items?.Listado || []).filter(it => it.Adjudicacion);
      const montoAdjudicadoTotal = itemsConAdjudicacion.reduce(
        (s, it) => s + (Number(it.Adjudicacion.MontoUnitario) || 0) * (Number(it.Adjudicacion.Cantidad) || 1), 0
      );
      const montoReal = Number(detalle.MontoEstimado) || montoAdjudicadoTotal || 0;
      const montoConocido = montoReal > 0;
      links.push({
        source: orgId, target: rubroId, kind: 'org-rubro',
        value: montoConocido ? montoReal : 1, // valor mínimo solo para que la línea sea visible
        montoConocido
      });

      // Proveedores: cada ítem adjudicado trae su propio proveedor
      if (itemsConAdjudicacion.length > 0) {
        const montoPorProveedor = new Map(); // rut -> {nombre, monto}
        for (const it of itemsConAdjudicacion) {
          const rut = it.Adjudicacion.RutProveedor;
          const nombre = it.Adjudicacion.NombreProveedor || 'Proveedor sin nombre';
          const monto = (Number(it.Adjudicacion.MontoUnitario) || 0) * (Number(it.Adjudicacion.Cantidad) || 1);
          if (!montoPorProveedor.has(rut)) montoPorProveedor.set(rut, { nombre, monto: 0 });
          montoPorProveedor.get(rut).monto += monto;
        }
        for (const [rut, { nombre, monto }] of montoPorProveedor) {
          const provId = `prov_${rut}`;
          upsertNode(provId, { type: 'prov', name: nombre, region: null });
          const montoConocidoProv = monto > 0;
          links.push({
            source: orgId, target: provId, kind: 'org-prov',
            value: montoConocidoProv ? monto : 1,
            montoConocido: montoConocidoProv
          });
        }
        // proveedor-proveedor: co-ganadores de ítems distintos en la misma licitación
        const idsProv = [...montoPorProveedor.keys()].map(rut => `prov_${rut}`);
        for (let a = 0; a < idsProv.length; a++) {
          for (let b = a + 1; b < idsProv.length; b++) {
            links.push({ source: idsProv[a], target: idsProv[b], kind: 'prov-prov', value: 1, montoConocido: false });
          }
        }
      }
    } catch (e) {
      console.warn('Error procesando licitación', codigo, e.message);
    }
  }

  // acumular totales por nodo (solo montos realmente conocidos, no los marcadores de "1")
  for (const l of links) {
    const s = nodes.get(l.source), t = nodes.get(l.target);
    const aporte = l.montoConocido ? l.value : 0;
    if (s) s.total += aporte;
    if (t) t.total += aporte;
  }

  return { nodes: [...nodes.values()], links };
}

app.get('/api/raw-adjudicada', async (req, res) => {
  try {
    const hoy = new Date();
    const url = `${BASE}?fecha=${fechaParam(hoy)}&estado=adjudicada&ticket=${TICKET}`;
    const apiRes = await fetchConReintento(url);
    const data = await apiRes.json();
    const lista = data.Listado || [];
    if (lista.length === 0) {
      return res.json({ mensaje: 'El filtro por estado no devolvió resultados', totalSinFiltro: null, urlUsada: url.replace(TICKET,'OCULTO') });
    }
    await sleep(4000);
    const codigo = lista[0].CodigoExterno;
    const detalle = await getDetalleLicitacion(codigo);
    res.json({ totalAdjudicadas: lista.length, primerCodigo: codigo, detalleAdjudicacion: detalle?.Adjudicacion, estadoDetalle: detalle?.Estado });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/raw-detalle', async (req, res) => {
  try {
    const hoy = new Date();
    const lista = await getLicitacionesDelDia(hoy);
    const codigo = req.query.codigo || lista[0]?.CodigoExterno;
    await sleep(2000);
    const url = `${BASE}?codigo=${codigo}&ticket=${TICKET}`;
    const apiRes = await fetchConReintento(url);
    const text = await apiRes.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch(e) {}
    res.json({
      codigoConsultado: codigo,
      urlConsultada: url.replace(TICKET, 'TICKET_OCULTO'),
      statusHTTP: apiRes.status,
      cuerpoCrudo: text.slice(0, 9000),
      parseadoOk: !!parsed
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/raw', async (req, res) => {
  try {
    const hoy = new Date();
    const lista = await getLicitacionesDelDia(hoy);
    res.json({ total: lista.length, primeros: lista.slice(0, 2) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/grafo', async (req, res) => {
  try {
    const muestra = Math.min(Number(req.query.muestra) || 5, 60);
    const soloAdjudicadas = req.query.adjudicadas === '1';
    const palabraClave = (req.query.q || '').trim();
    const claveCache = `${muestra}-${soloAdjudicadas}-${palabraClave}`;
    const force = req.query.refresh === '1' || cache.clave !== claveCache;
    if (!force && cache.grafo && Date.now() - cache.builtAt < CACHE_MS) {
      return res.json(cache.grafo);
    }
    const grafo = await construirGrafo({ muestra, soloAdjudicadas, palabraClave });
    cache = { builtAt: Date.now(), grafo, clave: claveCache };
    res.json(grafo);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`Nodo Público corriendo en http://localhost:${PORT}`);
});

// Auto-refresco: reconstruye el grafo solo, sin que el usuario tenga que pedirlo
const HORAS_ENTRE_REFRESCOS = 6;
setInterval(async () => {
  try {
    console.log('Actualizando datos en segundo plano...');
    const grafo = await construirGrafo({ muestra: 20 });
    cache = { builtAt: Date.now(), grafo };
    console.log('Datos actualizados:', new Date().toLocaleString('es-CL'));
  } catch (e) {
    console.warn('Auto-refresco falló:', e.message);
  }
}, HORAS_ENTRE_REFRESCOS * 60 * 60 * 1000);
