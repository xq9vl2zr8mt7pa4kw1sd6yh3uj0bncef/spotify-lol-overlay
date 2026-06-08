# Spotify LoL Overlay

Overlay Spotify desktop pour League of Legends.

## Fonctionnalités

- Affichage du morceau en cours
- Pochette, titre, artiste et progression
- Play / pause
- Musique précédente / suivante
- Volume vertical
- Queue Spotify limitée aux 10 prochains titres
- Clic sur un titre de la queue via simulation de skips
- Détection automatique de League of Legends ingame
- Icône tray Windows avec modes Afficher / Cacher / Automatique

## Prérequis

- Windows
- Spotify lancé en arrière-plan
- Compte Spotify connecté
- League of Legends en mode fenêtre sans bordure recommandé

## Installation dev

```bash
npm install
npm start
```

## Build Windows

```bash
npm run build:win
```

Les fichiers générés seront dans le dossier :

```txt
dist/
```

## Configuration Spotify Developer

Créer une application sur le Spotify Developer Dashboard.

Redirect URI à ajouter :

```txt
http://127.0.0.1:8888/callback
```

Scopes utilisés :

```txt
user-read-playback-state
user-modify-playback-state
user-read-currently-playing
```

## Utilisation

L’application se lance en arrière-plan avec une icône dans la zone de notification Windows.

Modes disponibles dans le tray :

- Afficher : force l’affichage de l’overlay
- Cacher : force le masquage de l’overlay
- Automatique : affiche l’overlay uniquement quand une partie League of Legends est détectée

## Note importante

Cette application n’interagit pas avec League of Legends.

Elle ne lit pas la mémoire du jeu, ne modifie aucun fichier du jeu et n’injecte rien dans le client. Elle détecte simplement la fenêtre du jeu et affiche une fenêtre overlay indépendante.