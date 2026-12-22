# Visual Reactive Engine

Aplicación fullscreen vertical que reproduce un vídeo de fondo y renderiza animaciones 3D en tiempo real según eventos recibidos desde una API WebSocket/HTTP.

**Stack:** TypeScript · Vite · Three.js · GSAP · WebSocket

**No incluye integración con TikTok ni OBS.** Expone una API local para que tú la conectes a la fuente que quieras.

---

## Inicio rápido

```bash
cd visual-reactive-engine
pnpm install
```

Levanta el motor visual:

```bash
pnpm run dev
```

En otra terminal, levanta la API de ejemplo:

```bash
pnpm run api
```

Abre `http://localhost:5173` y prueba:

```bash
curl -X POST http://localhost:8787/event \
  -H "Content-Type: application/json" \
  -d '{"action":"text","sender":"@ana","text":"¡Hola!","duration":5}'
```

Para ver una demo automática abre `http://localhost:5173/?demo`.

### Batalla de competidores

Abre `http://localhost:5173/?mode=competition` para iniciar la competencia. Solo los comentarios `A` o `B` (mayúscula o minúscula) votan; los nombres configurados siguen visibles en pantalla y se ajustan en `.env`. Los botones "ESCRIBE A" y "ESCRIBE B" indican cómo votar. El marcador muestra el puntaje real; cada voto hace caer además un cubo, que es solo decorativo. El primero en llegar a la meta gana y empieza otra ronda.

Para la variante de bombas, abre `http://localhost:5173/?mode=competition_bombs` y configura `APP_MODE=competition_bombs` en `gift-logic-api`. La carrera continúa hasta la meta configurada en `VITE_COMPETITION_TARGET` (3000 por defecto en este modo). Cada 15 minutos desde que se abre la página comienza una batalla de núcleos de 90 segundos: gana el lado que reciba más votos reales durante ese intervalo, o se anuncia empate. El resultado es independiente y no reinicia ni detiene la carrera; llegar a la meta principal sigue cerrando esa ronda. Las bases se agrietan por fases y, al quedar críticas, aparece el jefe final; la derrota hace colapsar la plataforma y despedaza el retrato.

Los regalos mantienen su conversión actual de 1 diamante = 3 bombitas para el siguiente voto válido del remitente. Desde 10 diamantes, el escudo absorbe hasta 5% de la vida de la base; desde 50, la megabomba añade 2% de daño. Cada combo de cinco votos consecutivos del mismo lado añade un punto de daño por cada grupo de cinco. Cuando un lado va 20% de la meta atrás, sus combos reciben un bonus adicional de 0,5% de daño. Los votos de regalos, seguidores y avisos aparecen en el centro. Cada 1,5–2 minutos sale un evento sorpresa: el primero que escribe `evento 1` o `evento 2` en 20 segundos elige la caja (si nadie escribe, elige el juego) y después se revela un efecto al azar: un lado gana o pierde puntos, o ambos ganan o pierden. La cantidad es un sexto de la meta (500 con meta 3000), recortada si el marcador no puede bajar de 0 o pasar la meta.

El modo clásico de regalos y mensajes sigue siendo el predeterminado. Puedes cambiar el inicio con `VITE_APP_MODE` y ajustar la batalla en `.env`; consulta el manual para todos los detalles.

---

## Documentación

Lee [`MANUAL.md`](./MANUAL.md) para:

- Todos los tipos de eventos soportados.
- Cómo añadir vídeos, imágenes y modelos.
- Cómo crear nuevos modos de animación.
- Cómo integrarlo con TikTok, OBS u otras fuentes.
- Build para producción.

---

## Estructura

```
src/
  core/          escena, cámara, renderer, motor de animación, vídeo
  api/           Event Manager + cliente WebSocket
  effects/       texto, imágenes, partículas, explosiones, modelos
  config/        modos visuales
server/          servidor WebSocket/HTTP de ejemplo
public/assets/   vídeos, imágenes y modelos
```
