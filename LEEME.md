# Ahorcado de preguntas

Juego para 2 personas en línea:

1. Quien **pregunta** escribe una pregunta (ej. "¿Cuál es tu comida favorita?").
2. Quien **responde** escribe su respuesta en secreto (ej. "Tacos al pastor").
3. Quien preguntó tiene que **adivinar la respuesta jugando al ahorcado**: letra por letra (6 fallos máximo) o arriesgando la respuesta completa (si falla, cuenta como un fallo).
4. Si la adivina, gana 1 punto quien preguntó; si se ahorca, gana 1 punto quien respondió.
5. En la siguiente ronda se intercambian los papeles.

Los acentos no importan (`á` = `a`), la `Ñ` cuenta como letra propia, y espacios o signos se muestran solos.

## Arrancarlo

Solo necesitas Node.js 18 o más nuevo (no hay que instalar paquetes):

```powershell
cd ahorcado-online
node server.js
```

La consola muestra dos direcciones:

- **En esta compu**: `http://localhost:3000`
- **En tu misma red**: `http://192.168.x.x:3000`. Si la otra persona está en tu mismo wifi, que abra esa. Si no carga, permite Node en el firewall de Windows cuando te lo pregunte.

Crea una sala, comparte el código de 4 letras o el enlace, y a jugar.

## Jugar por internet (con alguien en otra casa)

**Opción rápida (túnel temporal desde tu compu)**, con el servidor ya corriendo:

```powershell
npx cloudflared tunnel --url http://localhost:3000
```

Te da una dirección `https://...trycloudflare.com` que puedes mandarle a la otra persona. Funciona mientras tengas la compu y el comando abiertos.

**Opción permanente (gratis)**: sube esta carpeta a un repositorio de GitHub y créalo como *Web Service* en [Render](https://render.com) con el comando de inicio `node server.js`. Render pone el puerto solo (`PORT`).

> Las salas viven en la memoria del servidor: si lo reinicias, se borran las partidas en curso.
