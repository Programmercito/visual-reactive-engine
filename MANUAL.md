# Visual Reactive Engine — Manual de uso

Aplicación fullscreen vertical (890×1920) que reproduce un vídeo de fondo y renderiza animaciones 3D sobre él en tiempo real, controladas por eventos desde una API WebSocket/HTTP.
El buffer de salida se mantiene fijo en 890×1920. La vista previa se reduce proporcionalmente para caber en ventanas más pequeñas, sin cambiar la proporción ni recortar el contenido.

**Sin integración con TikTok ni OBS.** Solo expone una API local que tú puedes conectar a cualquier fuente externa.

---

## 1. Instalación

```bash
cd visual-reactive-engine
pnpm install
```

---

## 2. Arrancar el sistema

Necesitas **dos terminales**:

### Terminal 1 — Motor visual (Vite)
```bash
pnpm run dev
```
Abre `http://localhost:5173` en el navegador. Usa F11 para pantalla completa.

### Terminal 2 — API de eventos
```bash
pnpm run api
```
Levanta un servidor WebSocket + HTTP en `ws://localhost:8787` / `http://localhost:8787`.

### Modo competencia

Abre `http://localhost:5173/?mode=competition` para iniciar una batalla, o `?mode=classic` para usar los regalos y mensajes habituales. En competencia solo cuentan los votos `A` y `B` (sin distinguir mayúsculas; se admite puntuación alrededor). Las letras grandes sobre cada lado indican la opción; los nombres configurados siguen apareciendo en pantalla. El parámetro de la URL tiene prioridad sobre `.env`. Añade `&demo` para simular votos.

Para jugar con bombas, usa `?mode=competition_bombs` o `VITE_APP_MODE=competition_bombs` y configura `APP_MODE=competition_bombs` en `gift-logic-api`. La carrera mantiene los votos A/B hasta la meta configurada en `VITE_COMPETITION_TARGET` (3000 por defecto en este modo). Cada voto lanza una bomba contra la base rival.

Cada 15 minutos desde que se abre la página empieza una batalla de núcleos de 90 segundos. Su marcador cuenta los votos reales recibidos durante ese intervalo, incluidas las repeticiones de regalos, pero no los votos simulados ni los bonus de daño. Gana el lado con más votos, o se anuncia empate. El resultado no termina ni reinicia la carrera principal, y los votos pendientes siguen procesándose. Si se alcanza la meta principal durante el evento, se celebra la victoria normal y el evento continúa hasta agotar sus 90 segundos.

Las bases se agrietan al 20%, reciben impactos más intensos al 50% y 75%, y muestran un núcleo crítico y un jefe final cuando queda un cuarto de vida. Cada fase sacude la plataforma; al perder, la base se rompe en fragmentos y el retrato explota. Durante el evento, el reloj y su marcador se muestran en un panel oscuro con borde. El inicio y el resultado incluyen rayos, ondas expansivas y partículas.

Los diamantes se guardan para el próximo voto válido de quien los envió y conservan la conversión de 1 diamante = 3 bombitas. Un crédito de regalo de 10–49 diamantes carga un escudo que absorbe hasta 5% de la vida de una base; 50 o más activa una megabomba que añade 2% de daño. Cada grupo de cinco votos consecutivos reales del mismo lado suma un punto de daño adicional. Si un lado va al menos 20% de la meta atrás, cada combo suyo añade además 0,5% de daño. Las voces anuncian los hitos de votos y los eventos del chat. Cada 1,5–2 minutos sale un evento sorpresa: el primero que escribe `evento 1` o `evento 2` en 20 segundos elige la caja (si nadie escribe, elige el juego) y después se revela un efecto al azar: un lado gana o pierde puntos, o ambos ganan o pierden. La cantidad es un sexto de la meta (500 con meta 3000), recortada si el marcador no puede bajar de 0 o pasar la meta.

Son modos independientes: la competencia cuenta votos A/B y el modo clásico conserva las animaciones de mensajes y regalos. Ambos mantienen el borde; en competencia se ajusta a los bordes de la pantalla.

Para elegir los valores iniciales, copia `.env.example` a `.env` y ajusta:

```env
VITE_APP_MODE=competition
VITE_COMPETITOR_1=Messi
VITE_COMPETITOR_2=CR7
VITE_COMPETITION_TARGET=5000
VITE_COMPETITOR_1_IMAGE=/assets/images/messi-hero.jpg
VITE_COMPETITOR_2_IMAGE=/assets/images/cr7-hero.jpg
```

Reinicia Vite y recarga el navegador después de cambiar `.env`; en producción estas variables se fijan al hacer el build. Puedes reemplazar las fotos configurando otras rutas o URLs. Verifica los permisos de las imágenes antes de distribuir o monetizar la transmisión.

Las fotos por defecto vienen de Wikimedia Commons; los autores y licencias, que hay que acreditar, están en [`public/assets/images/ATTRIBUTION.txt`](public/assets/images/ATTRIBUTION.txt).

Las fotos llenan cada mitad de la pantalla y se recortan para cubrirla. El marcador muestra el puntaje real, el mismo que usan la voz, los eventos y la victoria. Por cada voto cae además un cubo sobre la base, solo como decoración; si llegan muchos votos juntos, los cubos siguen apareciendo después de que sube el número.
Para mantener la fluidez con muchos votos, los cubos acumulados dejan de simularse individualmente y permanecen visibles; los nuevos cubos siguen chocando con la pila.
Al iniciar una ronda, las bases están vacías: el primer cubo aparece al llegar el primer voto.

Cada voto produce un sonido breve; además, cada cubo produce otro sonido al chocar por primera vez. Si el navegador bloquea la reproducción automática, haz clic en la página o interactúa con la fuente de navegador en OBS para habilitar el audio. Ajusta su volumen en el mezclador de OBS.

Para comprobar la transparencia, coloca la fuente de navegador encima de otra fuente en OBS: un navegador o una escena vacía pueden mostrar negro o blanco detrás de las zonas transparentes.

Cada evento `text` cuenta solo si su contenido es exactamente `A` o `B`, sin distinguir mayúsculas y permitiendo puntuación alrededor; los nombres visibles no son opciones de voto. No cuentan frases, nombres ni mensajes que incluyan ambas letras. Con `repetitions` (entero positivo, por defecto `1`) el voto suma ese número al lado elegido. Cada lado tiene su propia cola: los votos se liberan en tandas a ritmo legible, sin esperar a que termine la cola rival, y nunca pasan la meta. Los diamantes guardados se aplican al próximo voto válido del remitente. Gana quien alcanza la meta individual; si ambos llegan en la misma tanda, se anuncia un empate. No se aceptan votos mientras terminan los cubos ni durante el anuncio. Cada navegador mantiene su propio marcador mientras está conectado.

```json
{ "action": "text", "sender": "@ana", "text": "A" }
```

---

## 3. Probar sin conexión externa

Añade `?demo` a la URL para ver una secuencia automática:

```
http://localhost:5173/?demo
```

También puedes enviar eventos desde la consola del navegador:

```js
vre.emit({ action: 'text', text: '¡Hola mundo!' });
vre.emit({ action: 'gift', sender: '@ana', gift: 'Rosa', count: 334 });
vre.emit({ action: 'particles', preset: 'gold-explosion' });
vre.emit({ action: 'spawn', asset: 'dragon', animation: 'fly' });
```

---

## 4. Enviar eventos desde la API

### WebSocket
Conecta cualquier cliente a `ws://localhost:8787` y envía JSON:

```json
{ "action": "text", "sender": "@ana", "text": "Nuevo seguidor", "duration": 5 }
```

Los regalos usan un evento independiente. `gift` es el nombre del regalo, `count` la cantidad de regalos (por defecto `1`) y `sender` es opcional. `diamonds` también es opcional: indica los diamantes **totales del evento**, no por unidad. El receptor no multiplica `diamonds` por `count`.

```json
{ "action": "gift", "sender": "@ana", "gift": "Rosa", "count": 3, "diamonds": 6, "duration": 5 }
```

En competencia, este ejemplo suma **6 votos a cada competidor**. Si no envías `diamonds` (o envías `null` o `""`), suma los 3 regalos a cada uno. `diamonds: 0` suma cero votos. Si lo envías, debe ser un entero no negativo; un valor inválido hace que se descarte el evento y se registre un error en la consola del navegador.

También se envía por HTTP con el mismo endpoint `POST /event`. En modo clásico, un regalo usa la misma animación que un comentario —cohete, fuegos artificiales y texto— y añade un objeto 3D: una rosa animada para `Rosa`/`Rose` o una caja que se abre para los demás. El texto muestra al donante, el regalo y su cantidad debajo del objeto; `diamonds` no cambia ese modo. Texto, regalos y demás efectos visuales comparten una única cola FIFO, con un máximo de tres eventos activos y posiciones reservadas para que no se pisen. El cohete y los fuegos artificiales forman parte del mismo evento de regalo. Para regalos reales de TikTok, un conector externo debe traducir los eventos de TikTok a este formato, incluyendo `diamonds` cuando esté disponible.

```powershell
$body = '{"action":"gift","sender":"@ana","gift":"Rosa","count":3,"diamonds":6,"duration":5}'

curl.exe -X POST http://localhost:8787/event `
  -H "Content-Type: application/json" `
  -d $body
```

### HTTP POST
```bash
curl -X POST http://localhost:8787/event \
  -H "Content-Type: application/json" \
  -d '{"action":"text","sender":"@ana","text":"Hola TikTok","duration":4}'
```

### PowerShell en Windows
Usa `curl.exe` y guarda el JSON en una variable para evitar problemas con comillas:

```powershell
$body = '{"action":"text","sender":"@ana","text":"Hola TikTok","duration":4}'

curl.exe -X POST http://localhost:8787/event `
  -H "Content-Type: application/json" `
  -d $body
```

---

## 5. Tipos de eventos soportados

| Acción | Campos | Descripción |
|--------|--------|-------------|
| `text` | `text`, `sender`, `mode`, `repetitions`, `duration` | Muestra el nombre del remitente, seguido de `:`, pequeño sobre el texto principal; en competencia, `repetitions` suma votos
| `gift` | `gift`, `sender`, `count`, `diamonds`, `duration` | Animación de regalo o votos en competencia |
| `show-image` | `image`, `x`, `y`, `scale`, `duration` | Imagen flotante PNG/WebP |
| `particles` | `preset`, `x`, `y`, `duration` | Sistema de partículas |
| `explosion` | `preset`, `x`, `y`, `duration` | Partículas + luz puntual |
| `spawn` | `asset`, `animation`, `duration` | Carga modelo GLB o geometría fallback |
| `set-mode` | `mode` | Cambia paleta de colores |
| `clear` | — | Recarga la página (limpia efectos) |

Los comentarios se ajustan al espacio del lienzo: se muestran hasta 10 líneas (máximo teórico de 240 caracteres sin remitente). Si se incluye un remitente, el espacio disponible para el comentario baja a un máximo teórico de 8 líneas (192 caracteres). El excedente se indica con `…`; el evento API puede contener más texto, pero no todo será visible a la vez.

### Ejemplos

```json
{ "action": "text", "sender": "@ana", "text": "¡Gracias por la rosa!", "mode": "gold", "duration": 5 }
{ "action": "gift", "sender": "@ana", "gift": "Rosa", "count": 334, "duration": 5 }
{ "action": "show-image", "image": "gift.png", "x": 0, "y": -2, "scale": 3, "duration": 4 }
{ "action": "spawn", "asset": "dragon", "animation": "fly", "duration": 8 }
{ "action": "particles", "preset": "gold-explosion", "x": 0, "y": 0, "duration": 2 }
{ "action": "set-mode", "mode": "cyber" }
```

---

## 6. Modos de animación

Los modos cambian colores, fuente y acentos. IDs disponibles:

- `default` — neón rosa/amarillo
- `cyber` — azul cian/morado
- `gold` — dorado
- `forest` — verde mágico

Puedes añadir más en `src/config/modes.ts`.

---

## 7. Assets

Coloca tus archivos en `public/assets/`:

```
public/assets/
  videos/background.mp4   → vídeo de fondo (H.264)
  images/gift.png         → imágenes para show-image
  models/dragon.glb       → modelos para spawn
```

Si no colocas nada, el motor usa **fallbacks automáticos**:

- Vídeo: gradiente animado.
- Imagen: caja rosa con el nombre del archivo.
- Modelo: icosaedro brillante con el nombre del asset.

### Formatos recomendados

- Vídeo: `.mp4` H.264, 890×1920 o mayor con la misma proporción, 30 FPS.
- Imágenes: `.webp` o `.png` con transparencia.
- Modelos: `.glb` optimizado, < 5 MB, animaciones incluidas.

---

## 8. Estructura del proyecto

```
src/
  core/
    scene.ts              escena Three.js
    camera.ts             cámara vertical 890×1920
    renderer.ts           WebGL renderer
    animation-engine.ts   loop y cola de efectos
    video-background.ts   vídeo de fondo + fallback
  api/
    events.ts             Event Manager
    websocket.ts          cliente WebSocket
  effects/
    text-animation.ts     texto animado con GSAP
    image-float.ts        imágenes flotantes
    particles.ts          sistema de partículas
    explosion.ts          explosión con luz
    model-actor.ts        modelos GLB / fallback
  config/
    modes.ts              modos visuales
  main.ts                 punto de entrada
server/
  api-server.js           servidor WebSocket/HTTP de ejemplo
public/assets/            vídeos, imágenes y modelos
```

---

## 9. Build para producción

```bash
pnpm run build
```

Sirve la carpeta `dist/` con `pnpm run preview` o con cualquier servidor estático.

Configura la URL del WebSocket en `.env`:

```env
VITE_WS_URL=ws://TU_SERVIDOR:8787
```

---

## 10. Conectar a TikTok / OBS en el futuro

Este proyecto **no incluye** esa integración. Para conectarlo:

1. Crea un bridge que escuche eventos de TikTok (gifts, follows, likes) u OBS (cambios de escena).
2. Transforma esos eventos en el JSON de este motor.
3. Envíalos por WebSocket o HTTP a `http://localhost:8787/event`.

Ejemplo conceptual:

```
TikTok Live API  →  Tu Bridge  →  POST /event  →  Visual Reactive Engine
```

---

## 11. Rendimiento

- El motor limita `devicePixelRatio` a 2.
- Usa `requestAnimationFrame` con delta time capado.
- Los efectos se destruyen automáticamente al terminar.
- Para mantener 60 FPS: usa modelos bajos en polígonos, texturas comprimidas y pocos efectos simultáneos.

---

## 12. Comandos útiles

| Comando | Descripción |
|---------|-------------|
| `pnpm run dev` | Modo desarrollo |
| `pnpm run build` | Build de producción |
| `pnpm run preview` | Previsualizar build |
| `pnpm run api` | Levantar API de eventos |
| `pnpm run demo` | Alias de `pnpm run api` |

---

Hecho con TypeScript, Vite, Three.js y GSAP.
