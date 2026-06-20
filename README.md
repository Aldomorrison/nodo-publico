# Nodo Público — datos reales de Mercado Público

Esto corre un servidor chico en tu computador que llama a la API oficial con tu ticket,
y le sirve los datos al gráfico (que abrís en el navegador). El ticket nunca queda
escrito en el HTML ni se sube a ningún lado: vive solo en el archivo `.env`, en tu máquina.

## Paso 0 — Instalar Node.js (si no lo tienes)

1. Ve a https://nodejs.org y descarga la versión "LTS".
2. Instálala como cualquier programa (Siguiente, Siguiente, Instalar).
3. Para verificar que quedó instalado, abre una terminal (en VS Code: menú **Terminal → New Terminal**) y escribe:
   ```
   node -v
   ```
   Si te muestra un número de versión (ej. v20.x.x), está listo.

## Paso 1 — Abrir el proyecto en VS Code

1. Abre VS Code.
2. **File → Open Folder…** y selecciona la carpeta `nodo-publico` (la que descargaste).
3. Abre la terminal integrada: **Terminal → New Terminal**.

## Paso 2 — Confirmar tu ticket

Abre el archivo `.env` (ya viene con tu ticket cargado). Debe verse así:

```
MERCADOPUBLICO_TICKET=15014359-58DE-4884-AFC3-605A53B442B7
PORT=3000
```

Si en algún momento ChileCompra te da un ticket nuevo, solo reemplaza ese valor.

## Paso 3 — Instalar dependencias

En la terminal, escribe (una sola vez, o cada vez que cambie package.json):

```
npm install
```

Vas a ver que se crea una carpeta `node_modules` — es normal, ahí quedan las
librerías que usa el servidor (Express, dotenv, node-fetch).

## Paso 4 — Levantar el servidor

```
node server.js
```

Si todo va bien, vas a ver en la terminal:

```
Nodo Público corriendo en http://localhost:3000
```

**Deja esa terminal abierta** — mientras esté corriendo, el servidor sigue vivo.
Para detenerlo en cualquier momento: `Ctrl + C`.

## Paso 5 — Abrir la web

Abre tu navegador (Chrome, etc.) y entra a:

```
http://localhost:3000/nodo-publico.html
```

La primera carga puede tardar 10–30 segundos porque el servidor está consultando
la API real licitación por licitación (la API solo permite ~1 consulta por segundo).

## Si algo falla

- **"Host not in allowlist" o error de red**: no debería pasar acá, porque corre en tu compu, no en un sandbox restringido. Si pasa, revisa tu conexión a internet.
- **Error 403 / ticket inválido**: revisa que copiaste el ticket completo en `.env`, sin espacios.
- **La página carga pero el grafo sale vacío**: puede que ese día no haya licitaciones adjudicadas en la muestra que se pidió. Prueba agregando `?dias=3` a la URL: `http://localhost:3000/nodo-publico.html` (el parámetro de días lo maneja `/api/grafo?dias=3`, lo podemos ajustar juntos si quieres que cubra siempre, por ejemplo, la última semana).
- **Quiero forzar una recarga de datos** (en vez de esperar el cache de 10 min): entra a `http://localhost:3000/api/grafo?refresh=1` una vez, y luego recarga `nodo-publico.html`.

## Qué hace cada archivo

- `server.js` — pide los datos a `api.mercadopublico.cl`, los transforma a nodos/links, y los entrega en `/api/grafo`.
- `public/nodo-publico.html` — el grafo interactivo (D3.js), ahora pidiendo los datos reales al servidor en vez de generarlos.
- `.env` — tu ticket. No lo compartas ni lo subas a internet (por ejemplo, a GitHub).

## Próximos ajustes posibles

Una vez que veas los datos reales corriendo, probablemente algunos nombres de campos
de la API necesiten afinarse (la documentación pública no detalla 100% la estructura
del JSON de adjudicación). Si me compartes un ejemplo de la respuesta real
(`http://localhost:3000/api/grafo` abierto en el navegador, copiado y pegado),
ajusto `server.js` para que el mapeo de proveedores y rubros sea exacto.
