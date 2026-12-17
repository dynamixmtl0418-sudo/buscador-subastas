# Buscador de subastas en Canadá

Busca en un solo lugar las subastas activas de sitios canadienses donde **no hay que pagar depósito ni cuota para ofertar**. Los resultados salen ordenados por fecha de cierre, con el precio actual y su historial. Puedes seguir subastas (★), guardar búsquedas y recibir alertas.

## Fuentes incluidas

| Fuente | Depósito para ofertar | Comisión del comprador |
|---|---|---|
| [GCSurplus](https://gcsurplus.ca) (Gobierno de Canadá, todo el país) | No | No |
| [Alberta Online Auction](https://surplus.gov.ab.ca/OA/) (Gobierno de Alberta) | No | No |

Para ofertar hay que crear una cuenta gratis en cada sitio. La app solo busca y avisa; la oferta se hace en el sitio original.

## Cómo usarla en tu computadora

1. Instala [Node.js](https://nodejs.org) versión 20 o más reciente.
2. Abre una terminal en esta carpeta y ejecuta:
   ```
   npm install
   npm start
   ```
3. Abre http://localhost:3000 en el navegador. La primera actualización tarda unos minutos; después se repite cada 30 minutos.

## Alertas

- **Favoritos (★):** aviso si cambia el precio o la fecha de cierre, 24 h y 1 h antes del cierre, y cuando termina.
- **Búsquedas guardadas ("Avisarme de nuevos"):** aviso cuando aparece una subasta nueva que coincide, por ejemplo "Ford Explorer".
- Las alertas aparecen en la pestaña 🔔. Para recibirlas también por correo, define estas variables antes de `npm start`:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=tu_correo@gmail.com
SMTP_PASS=contraseña_de_aplicación
ALERT_EMAIL_TO=donde_quieres_recibirlas@ejemplo.com
```

## Otras opciones

- `PORT` (por defecto 3000), `SYNC_MINUTES` (por defecto 30), `DB_PATH` (por defecto `data/subasta.db`).
- `APP_PASSWORD`: pide contraseña al abrir la app. Úsala si la publicas en internet.

## Añadir más sitios

Cada sitio es un archivo en `src/sources/` con una función `fetchAll()` que devuelve artículos `{ source, extId, title, url, image, location, category, price, priceLabel, closesAt, status }`. Añádelo a la lista `SOURCES` en `src/sync.js`.

## Pruebas

`npm test`
