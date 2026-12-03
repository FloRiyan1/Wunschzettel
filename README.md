# Mein Wunschzettel

Eine schlanke, selbst gehostete Wunschzettel-Web-App mit Node.js (ohne externe Pakete).

## Funktionen

- **Passwortgeschützter Bearbeitungsmodus**: Nur du kannst nach dem Login Wünsche und Produkt-Links hinzufügen, bearbeiten, sortieren oder löschen.
- **Automatische Link-Vorschau**: Füge einen Shop-Link ein und klicke auf **„Vorschau laden“**, um Titel, Preis, Bild und Beschreibung automatisch zu übernehmen (oder manuell auszufüllen).
- **Öffentliche Besucher-Ansicht ohne Login**: Freunde und Familie öffnen einfach deinen Link, sehen alle Wünsche mit anklickbaren Shop-Links und können filtern oder suchen.
- **Reservierungsfunktion**: Besucher können Wünsche reservieren, damit nichts doppelt geschenkt wird. Die eigene Reservierung lässt sich im selben Browser jederzeit wieder aufheben.
- **Überraschungsmodus**: Standardmäßig aktiv — im eingeloggten Zustand blendet der Server alle Reservierungen für dich aus, sodass die Überraschung erhalten bleibt. In den Einstellungen jederzeit umschaltbar.
- **JSON-Backup**: Exportiere deinen Wunschzettel jederzeit als JSON-Datei.

## Mit Docker starten

### Mit Docker Compose (empfohlen)

```bash
docker compose up -d --build
```

Die Website ist danach unter `http://localhost:3001` erreichbar. Deine Wünsche und dein Passwort bleiben im Docker-Volume `wunschzettel_data` dauerhaft gespeichert.

Zum Stoppen:

```bash
docker compose down
```

### Direkt mit Docker (ohne Compose)

```bash
docker build -t wunschzettel .
docker run -d --name wunschzettel -p 3001:3001 -v wunschzettel_data:/app/data --restart unless-stopped wunschzettel
```

Optional kannst du ein festes Passwort per `-e ADMIN_PASSWORD=dein-passwort` mitgeben (oder in `docker-compose.yml` einkommentieren).

## Lokal ohne Docker starten

Voraussetzung: **Node.js 18 oder neuer** (keine `npm install`-Abhängigkeiten nötig).

```bash
node server.js
```

Öffne anschließend im Browser:

```text
http://localhost:3001
```

Beim ersten Besuch klickst du oben rechts auf **„Einrichten“** (oder im Begrüßungsbanner auf **„Passwort festlegen“**) und wählst dein Passwort.

## Konfiguration über Umgebungsvariablen (optional)

| Variable | Standard | Beschreibung |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Netzwerk-Interface |
| `DATA_FILE` | `./data/wishlist.json` | Speicherort der Datendatei |
| `ADMIN_PASSWORD` | *(leer)* | Optional festes Passwort (überschreibt das im Browser gespeicherte Passwort) |

## Online hosten (damit andere deinen Link öffnen können)

Da die App keine externen Pakete benötigt, kannst du sie sehr einfach kostenlos oder günstig hosten, z. B. bei **Render**, **Railway**, **Fly.io** oder auf einem eigenen VPS/Raspberry Pi:

1. Lade diesen Ordner in ein Git-Repository (z. B. GitHub) hoch.
2. Erstelle einen neuen **Web Service** (Node.js) mit Start-Befehl `node server.js`.
3. Setze optional eine **Persistent Disk** (z. B. gemountet auf `/var/data`) und die Umgebungsvariable `DATA_FILE=/var/data/wishlist.json`, damit deine Wünsche bei Neustarts erhalten bleiben.
4. Setze optional `ADMIN_PASSWORD` direkt in den Host-Einstellungen.
5. Teile anschließend die öffentliche URL mit Freunden und Familie!

## Tests ausführen

```bash
node --test tests/*.test.js
```

## Passwort vergessen?

Wenn du die App lokal betreibst, öffne `data/wishlist.json` und entferne den `"auth"`-Eintrag (oder setze ihn auf `null`). Nach einem Neustart von `node server.js` kannst du im Browser ein neues Passwort vergeben.
