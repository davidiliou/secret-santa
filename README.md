# Secret Santa familial

Petite application pour organiser un Secret Santa. L’organisateur importe un fichier Excel, lance le tirage, puis distribue un code personnel à chaque personne. Chacun découvre **seulement** sa propre cible, avec son prénom et son code.

L’interface est en français.

## Lancer avec Docker

Il faut Docker et le plugin Compose.

```bash
cp .env.example .env
```

Ouvrez `.env` et changez `ADMIN_PASSWORD`. Puis :

```bash
docker compose up -d --build
```

L’application écoute sur le port **8089** de la machine : <http://localhost:8089>.

La page publique est `/`. La page organisateur est `/admin`.

Arrêter le conteneur : `docker compose stop`. Les données restent dans le volume. Pour tout effacer, y compris la base : `docker compose down -v`.

## Derrière Caddy

Le conteneur est prévu pour rester sur la machine, avec Caddy devant :

```
secret-santa.iliou.ovh {
    reverse_proxy 127.0.0.1:8089
}
```

Ne publiez pas le port 8089 sur Internet : l’entrée publique est Caddy. L’application fait confiance à un seul proxy (`X-Forwarded-For`) pour la limite de tentatives.

Dans `.env`, vous pouvez ajouter `COOKIE_SECURE=true` une fois le site servi en HTTPS.

## Variables d’environnement

| Variable | Rôle |
| --- | --- |
| `ADMIN_PASSWORD` | Mot de passe de `/admin`. Obligatoire. |
| `DATA_DIR` | Dossier du fichier SQLite. Docker utilise `/data` (volume). |
| `PORT` | Port d’écoute **dans** le conteneur. Docker le fixe à `3000`. |
| `PUBLIC_URL` | Adresse imprimée sur les cartes de codes. Par défaut `https://secret-santa.iliou.ovh`. |
| `COOKIE_SECURE` | `true` pour ajouter le drapeau `Secure` au cookie. |
| `RATE_LIMIT_MAX` | Nombre d’essais autorisés par adresse IP (défaut `40`). |
| `RATE_LIMIT_WINDOW_MS` | Fenêtre de cette limite, en millisecondes (défaut `900000`, soit 15 minutes). |
| `TRUST_PROXY` | `0` pour ignorer `X-Forwarded-For`. |

Le fichier `.env` n’est pas versionné. `.env.example` l’est.

## Utilisation

### 1. Importer les participants

1. Ouvrez `/admin` et entrez le mot de passe.
2. Téléchargez le modèle Excel, ou partez de `template_secret_santa.xlsx` à la racine du dépôt.
3. Remplissez la feuille **Participants** :
   - **Prénom** : un prénom par personne, unique. `Inès` et `ines` sont la même personne (la casse et les accents ne comptent pas). Un trait d’union compte : `Jean-Pierre` et `Jean Pierre` sont deux prénoms différents.
   - **Famille** : le foyer, par exemple `Dupont-Martin`. Deux personnes de la même famille ne peuvent pas se tirer.
   - **Code** : facultatif. Laissez vide pour un code aléatoire de 5 caractères, facile à recopier (sans `0`, `O`, `1`, `I` ni `L`). Si vous le remplissez, 3 à 12 lettres ou chiffres.
4. Envoyez le fichier. L’application affiche un aperçu. **Rien n’est remplacé tant que vous ne confirmez pas.**
5. Confirmez. La liste précédente et l’éventuel tirage sont effacés. Les doublons de prénom sont refusés, avec les numéros de ligne.

### 2. Lancer le tirage

Le bouton **Lancer le tirage** attribue à chaque personne exactement une cible :

- personne ne se tire soi-même ;
- personne ne tire quelqu’un de sa famille ;
- chacun offre un cadeau et chacun en reçoit un (une seule boucle).

Si une famille compte **plus de la moitié** des participants, le tirage est impossible : un message l’explique, et aucun résultat n’est enregistré.

**Relancer le tirage** demande une confirmation : les codes restent les mêmes, les cibles changent. **Effacer le tirage** retire les cibles et garde les participants.

Par défaut, la page organisateur **ne montre pas** qui a tiré qui.

### 3. Distribuer les codes

Depuis la page organisateur :

- **Télécharger les codes (.xlsx)** : prénom, famille, code. Pas les cibles.
- **Page à imprimer** : une carte par personne, à découper et à remettre en main propre. L’adresse du site est imprimée dessus.

### 4. Partager l’adresse

Envoyez uniquement l’adresse publique, par exemple <https://secret-santa.iliou.ovh>. Chacun ouvre la page, saisit son prénom et son code, et voit « Tu offres un cadeau à : … ».

Un mauvais code produit le même message qu’un prénom inconnu. Les essais sont limités légèrement par adresse IP, pour qu’une famille derrière la même box puisse quand même tous consulter leur cible.

### 5. Révéler, seulement si vous y tenez

Le bouton **Révéler tous les résultats** demande une confirmation explicite. Il affiche les paires sur la page organisateur seulement. Vous pouvez les masquer à nouveau. Relancer ou effacer le tirage recache les résultats.

## Persistance

Les participants, les codes et le tirage sont dans un fichier SQLite (`secret-santa.sqlite`), dans `DATA_DIR`. Le volume Docker `santa-data` survit aux redémarrages du conteneur (`restart: unless-stopped`).

Un contrôle de santé interroge `/health`.

## Développement

Node.js 22 ou plus récent.

```bash
cp .env.example .env
npm install
npm test
npm start
```

Sans Docker, l’application écoute sur le port 3000.

`npm test` vérifie le tirage (contraintes, nombreuses répétitions, famille trop nombreuse, accents), l’import Excel, et le parcours import → tirage → consultation.

Pour régénérer le modèle Excel :

```bash
npm run generate-template
```
