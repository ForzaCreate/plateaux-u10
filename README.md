# Plateau EDR – RC Noisy-le-Grand

Appli web pour téléphone : préparer un plateau de rugby U10 de 2 à 5 clubs (3 proposés au départ), saisir les scores à plusieurs en direct, obtenir les classements.

## Le jour du plateau

1. **Avant les matchs**, l’organisateur touche « Nouveau plateau » : noms des autres clubs, 1 ou 2 équipes par club, couleurs, 1, 2 ou 3 terrains. L’appli propose l’ordre qui demande le moins de rotations possible : c’est toujours la priorité. Les secondes mi-temps suivent le même ordre que les premières. Ensuite, elle réduit la plus longue attente d’une équipe dans une série (avant son premier match et après le dernier compris), puis le nombre de matchs joués d’affilée, puis cherche des attentes semblables pour toutes les équipes. La pause entre les deux séries n’est pas comptée comme une attente. Jusqu’à 4 équipes sur le plateau, tout le monde se rencontre, même les deux équipes d’un même club. À partir de 5, elles ne se rencontrent que si l’organisateur coche « Faire se rencontrer les équipes d’un même club ». Tous les matchs sont complets, sauf avec deux clubs à deux équipes et un club à une équipe (2 + 2 + 1), sans cette case : ce dernier joue alors une seule mi-temps contre chaque équipe 2, pour que les temps de jeu restent à une mi-temps près. Ces deux rencontres viennent le plus tard possible dans leur série, sans passer avant les repos ; elles ne sont donc pas toujours les dernières. « Durée d’une mi-temps », facultatif, donne à tous les éducateurs une fourchette de durée totale, puis de temps restant sur l’écran Matchs. L’appli additionne une mi-temps par rotation et 3 à 5 minutes de battement entre deux rotations. « Ajuster les rencontres » permet de changer l’ordre, de jouer une rencontre en entier, de la réduire à une mi-temps ou de la supprimer. Sur un nouveau plateau, les rencontres restantes se rangent alors d’elles-mêmes, tant que vous n’avez pas changé leur ordre à la main. Sinon, si un autre ordre fait gagner du temps, l’appli propose « Réordonner pour moins de rotations », qui garde vos suppressions.
   « Rencontres » propose « Toutes les équipes », le choix habituel, ou « Par niveau », pour les jours où il y a beaucoup d’équipes : les équipes 1 se rencontrent entre elles, les équipes 2 entre elles (l’équipe d’un club qui n’en a qu’une est une équipe 1). Avec 5 clubs à deux équipes, cela fait 20 rencontres au lieu de 40. S’il n’y a qu’une équipe 2 sur le plateau, elle ne joue pas : l’appli le dit. On peut changer d’avis en cours de plateau : les scores entre équipes 1 et équipes 2 ne comptent plus, mais restent enregistrés et reviennent avec « Toutes les équipes ».
   « Format » propose « Aller-retour (2 mi-temps) », le format habituel, ou « Match sec (1 mi-temps) » : chaque équipe ne rencontre les autres qu’une fois, utile quand il y a beaucoup d’équipes. On peut changer de format en cours de plateau : les scores saisis sont gardés, et l’appli annonce ceux qui ne comptent plus.
   « Ajouter un club », sous le dernier club, permet d’aller jusqu’à cinq, Noisy-le-Grand compris. « Retirer ce club », sous chaque autre club, permet de descendre à deux. L’appli indique le nombre de rotations par série, pour voir s’il faut supprimer des rencontres.
2. **Partager** : l’onglet « Partage » donne un lien à envoyer et un QR code à faire scanner. Chaque éducateur indique son prénom à la première ouverture.
3. **Pendant les matchs**, on touche une rencontre, puis + ou − à chaque essai. À la fin de la mi-temps, on touche « Valider la mi-temps ». Ensuite, seuls celui qui a validé et l’organisateur peuvent la corriger : « Corriger », le bon score, puis « Valider la correction ». D’ici là, rien ne change pour les autres et la mi-temps reste validée ; si l’on quitte l’écran sans avoir validé ni annulé, l’appli le demande. La correction est une nouvelle validation, au nom de celui qui corrige. Pour une mi-temps validée par erreur : « Corriger », puis « Annuler la validation ».
4. **À la fin**, « Classement » donne les tableaux, dans cet ordre : « Général » (toutes les équipes, au total des points), « Équipes 1 », « Équipes 2 » dès que deux équipes 2 se rencontrent, et « Général à la moyenne » (les points divisés par le nombre de matchs joués). « Résultats » donne la liste à recopier sur les feuilles de match. Dans les deux généraux, une rencontre d’une seule mi-temps compte pour un demi-match : une équipe peut donc avoir joué « 2,5 » matchs, et une victoire y vaut 1,5 point. En match sec, chaque rencontre compte pour un match entier.
5. **Enregistrer**, en cours de plateau comme à la fin : dans « Résultats », « Enregistrer en PDF » ouvre l’écran d’impression du téléphone, d’où l’on garde une feuille au nom du plateau, avec les classements et tous les scores. « Copier le récapitulatif » donne le même contenu en texte, à coller dans une messagerie.
6. **Supprimer** un plateau d’essai ou créé par erreur : « Supprimer ce plateau », dans « Mes plateaux » à l’accueil ou dans le menu du plateau (en haut, sous votre prénom). Réservé à l’organisateur ; après confirmation, les scores sont effacés pour tout le monde. Les autres éducateurs ont « Retirer de ma liste », qui ne change rien pour personne d’autre. Pour effacer un plateau créé par quelqu’un d’autre, voir « Mode administrateur » plus bas.

Une mi-temps ne compte qu’une fois validée, même à 0–0.

## Sans Firebase

L’appli fonctionne telle quelle sur **un seul téléphone**, sans aucun réglage : il suffit de la publier (étape 2 ci-dessous). Les plateaux restent sur ce téléphone. L’onglet « Partage » le rappelle : pour saisir à plusieurs, il faut Firebase.

Quand vous activez Firebase, les plateaux déjà créés restent sur ce téléphone, en lecture seule : leurs scores et leurs classements se consultent toujours, mais ils ne se partagent pas. « Supprimer ce plateau » les efface de ce téléphone.

## 1. Créer le projet Firebase (saisie à plusieurs)

Firebase est le service gratuit de Google qui transmet les scores d’un téléphone à l’autre. Il faut un compte Google. Les libellés de la console changent parfois : cherchez l’idée, pas le mot exact.

1. Sur <https://console.firebase.google.com>, créez un projet. Les statistiques (Analytics) ne servent pas ici, vous pouvez les refuser.
2. Dans la liste des produits, trouvez la base de données **Realtime Database** (pas « Firestore », qui est un autre produit) et créez-la :
   - emplacement : **en Europe** (Belgique, « europe-west1 »). Il ne se change plus ensuite ;
   - règles de départ : choisissez le mode **verrouillé**, vous les remplacerez à l’étape 5.
3. Trouvez la partie **Authentication** (connexion des utilisateurs), puis la liste des méthodes de connexion, et activez la méthode **anonyme**. Personne n’aura de compte à créer : elle sert à distinguer les téléphones.
4. Dans les paramètres du projet, ajoutez une **application Web**. Firebase affiche un bloc `firebaseConfig = { … }`. Ouvrez `js/firebase-config.js`, remplacez la dernière ligne `export default null;` par ce bloc, sous cette forme, puis enregistrez :

   ```js
   export default {
     apiKey: "AIza…",
     authDomain: "mon-projet.firebaseapp.com",
     databaseURL: "https://mon-projet-default-rtdb.europe-west1.firebasedatabase.app",
     projectId: "mon-projet",
     appId: "1:1234567890:web:abcdef",
   };
   ```

   Vérifiez que la ligne **`databaseURL`** est présente : elle peut manquer si l’application Web a été ajoutée avant la base. L’adresse est affichée en haut de la page de la base de données.
5. Revenez à la base de données, ouvrez ses **règles** de sécurité, effacez tout, collez le contenu de `database.rules.json` et publiez.

Les valeurs de `firebase-config.js` ne sont pas des secrets : tout visiteur du site peut les lire, c’est prévu. **Ce sont les règles de l’étape 5 qui protègent les données.** Ne laissez jamais la base en « mode test ».

## 2. Publier sur GitHub Pages

1. Créez un compte sur <https://github.com>, puis un dépôt (repository), par exemple `plateaux`. Avec un compte gratuit, il doit être **public**.
2. Déposez-y les fichiers en gardant les dossiers : `index.html`, `manifest.webmanifest`, `sw.js`, `assets/`, `css/`, `js/`. Les dossiers `docs/`, `tests/` et `tools/` ne servent pas au site.
3. Dans les réglages du dépôt, partie **Pages**, choisissez de publier depuis la branche principale (`main`), dossier racine.
4. Après quelques minutes, l’adresse du site s’affiche au même endroit : `https://votre-compte.github.io/plateaux/`.

### Modifier l’appli plus tard

- `js/firebase-config.js` et `assets/logo.png` : remplacez le fichier, c’est tout.
- **Tout autre fichier du site** (`index.html`, `css/`, `js/`…) : changez aussi la valeur de `VERSION` au début de `sw.js`, sinon les téléphones déjà équipés gardent l’ancienne version. Avec Node.js, `npm run version` le fait ; à la main, n’importe quelle nouvelle valeur convient. À la visite suivante, le téléphone télécharge la nouvelle version et affiche « Nouvelle version disponible, rechargez ». Rien à vider à la main.
- **Publiez entre deux plateaux, jamais pendant**, puis faites recharger l’appli sur **tous** les téléphones avant le plateau suivant. Un téléphone resté sur l’ancienne version, hors ligne, peut garder les saisies faites pour « le club 2 » ou « le club 3 » sans savoir lequel, si le plateau a été enregistré pour la dernière fois par l’ancienne version. Si l’organisateur, déjà à jour, retire alors un club, les saisies de ce club, mais aussi celles des clubs placés après lui, seraient enregistrées pour le club qui a pris cette place, sans message. Un plateau créé ou enregistré avec la nouvelle version, puis reçu par ce téléphone avant les saisies, n’a pas ce défaut. Une fois tous les téléphones à jour, le risque n’existe plus.
- Un téléphone pas encore à jour affiche « Plateau illisible » pour un plateau à 2 clubs ou sur 3 terrains, et conseille à tort d’en préparer un nouveau : le plateau va bien, il suffit de recharger l’appli.
- « Par niveau », lui, ne rend pas le plateau illisible sur un téléphone pas encore à jour : les matchs et les scores y sont les mêmes, seuls les tableaux « Général » et « Équipes 2 » manquent. Mais si l’organisateur modifie la mise en place ou la durée depuis une ancienne version, le plateau repasse à « Toutes les équipes » sans les rencontres entre niveaux : rechargez l’appli, puis choisissez de nouveau « Par niveau ».
- `database.rules.json` : ce fichier ne sert pas au site, `VERSION` ne change pas. Quand il change, effacez les règles publiées dans Firebase, collez le nouveau contenu et publiez (étape 5 de la première partie).

**Passage à 5 clubs : les règles sont à recoller une fois.** Si vous avez publié des règles avant cette version, recollez `database.rules.json` dans Firebase. Sans cela, l’appli marche toujours à 3 clubs, mais Firebase refuse un plateau de 4 ou 5 clubs.

**Durée partagée : les règles sont à recoller encore une fois.** L’estimation de durée s’enregistre avec le plateau, ce que les règles publiées avant cette version refusent. Recollez `database.rules.json` dans Firebase. En attendant, tout le reste marche : le plateau s’enregistre sans sa durée, et l’organisateur, prévenu par un message, reste le seul à voir l’estimation, jusqu’à la fermeture de l’appli. Une fois les règles recollées, choisissez de nouveau la durée (« Modifier », sur l’écran Matchs) pour la partager.

**Passage à 2 clubs et à 3 terrains : les règles sont à recoller encore une fois.** Les règles publiées avant cette version refusent un plateau à 2 clubs, sur 3 terrains ou par niveau (un seul collage suffit pour les trois). Recollez `database.rules.json` dans Firebase (étape 5 de la première partie). En attendant, l’appli affiche « Firebase a refusé ce plateau… » et n’enregistre rien ; de 3 à 5 clubs sur 1 ou 2 terrains, avec « Toutes les équipes », tout marche comme avant.

**Mode administrateur : les règles sont à recoller avant de l’utiliser.** Voir la partie 4. En attendant, tout le reste marche comme avant, et l’écran « Administration » dit que ce mode n’est pas encore activé.

## 3. Ajouter le logo

Déposez le logo du club sous le nom exact `assets/logo.png` : PNG à fond transparent, environ 353 × 400 pixels, lisible sur le bleu marine de l’en-tête. En attendant, l’en-tête affiche « RCN ».

## 4. Mode administrateur (faire le ménage)

Avec un mot de passe que vous choisissez, votre téléphone voit **tous** les plateaux, même créés par d’autres, et peut les supprimer. Ce mode n’existe qu’avec Firebase.

### L’activer, une seule fois

1. **Recollez les règles** : dans la console Firebase, ouvrez la base de données (Realtime Database), puis ses règles. Effacez tout, collez le contenu de `database.rules.json` et publiez.
2. Au même endroit, ouvrez les **données** de la base (« Données » ou « Data »). C’est une arborescence, avec `plateaux` si un plateau existe déjà.
3. Placez-vous sur la **racine**, la toute première ligne, qui porte l’adresse ou le nom de la base. Ajoutez-lui un enfant (cherchez un « + ») nommé `admin`, puis, à l’intérieur, un enfant nommé `code` dont la valeur est votre mot de passe. Vous devez obtenir :

   ```text
   (racine)
   ├── admin
   │   └── code: "votre mot de passe"
   └── plateaux
   ```

   - Tout en minuscules : `admin` et `code`, exactement.
   - Le mot de passe a 64 caractères au plus. Si la console demande un type, choisissez le texte (« string »). Des chiffres seuls marchent aussi, mais un code court comme « 1234 » se devine en quelques essais : préférez des mots.
   - Pas d’espace au début ni à la fin.

N’écrivez ce mot de passe nulle part dans les fichiers du site : ils sont publics.

### L’utiliser

En bas de l’accueil, touchez « Administration », puis entrez le mot de passe. Le téléphone reste administrateur jusqu’à « Quitter le mode administrateur ».

- La liste va du plateau le plus récent au plus ancien, avec le nombre de mi-temps validées. « Créé sur ce téléphone » signale les vôtres.
- « Supprimer » efface un plateau et ses scores, pour tout le monde, après confirmation.
- « Supprimer les plateaux créés il y a plus de 30 jours » annonce d’abord combien sont concernés, leurs dates, et combien sont les vôtres ou illisibles. Un plateau sans date connue, ou daté dans le futur, n’en fait jamais partie : supprimez-le à part.
- « Plateau illisible » : ses données sont abîmées. Il ne s’ouvre pas, mais se supprime.
- La liste ne bouge pas toute seule : « Actualiser » la relit. Elle télécharge tous les plateaux : si un jour elle ne se charge plus, il y en a trop. Supprimez-en alors dans la console Firebase, dans les données, sous `plateaux`.
- Un administrateur ne modifie ni la mise en place, ni les scores validés par d’autres : il ne peut que supprimer. Ouvrir un plateau l’ajoute à « Mes plateaux » sur votre téléphone.

Si l’accès est refusé, vérifiez dans l’ordre : le mot de passe (majuscules et minuscules comptent), puis, dans la console, que `admin` est bien à la racine, que `code` est dedans et que sa valeur est bien votre mot de passe. Si l’appli dit que le mode n’est pas activé, les règles ne sont pas encore recollées.

### Changer le mot de passe, ou retirer l’accès à un téléphone perdu

Dans les données de la base, remplacez la valeur de `admin/code`. **Tous** les téléphones administrateurs perdent aussitôt l’accès, le téléphone perdu compris ; entrez le nouveau mot de passe sur ceux que vous gardez. Pour couper entièrement le mode administrateur, supprimez `admin` dans la console.

La branche `admins` (avec un « s ») apparaît toute seule : elle retient les téléphones qui ont entré le mot de passe. N’y touchez pas.

### Quelle sécurité ?

Simple, et c’est voulu. **Toute personne qui connaît le mot de passe peut supprimer tous les plateaux, sans retour possible.** Rien ne limite le nombre d’essais : évitez « rugby », « noisy », « 1234 » ou le nom du club, et préférez trois ou quatre mots sans rapport entre eux. N’utilisez pas un mot de passe qui vous sert ailleurs : il est lisible dans la console par toute personne qui a accès au projet Firebase. Le site, lui, ne permet à personne de le lire.

## À savoir

- **Les droits de l’organisateur sont liés au navigateur qui a créé le plateau.** Effacer les données du navigateur, changer de téléphone ou de navigateur les fait perdre : les scores restent, mais plus personne ne peut modifier la mise en place ni corriger les mi-temps validées par d’autres. Seul un administrateur peut encore supprimer le plateau (partie 4).
- **Sur iPhone**, l’icône ajoutée à l’écran d’accueil et Safari ne partagent pas leurs données. Choisissez l’un des deux et gardez-le : installez l’icône *avant* de créer le plateau, puis passez toujours par elle. Safari peut aussi effacer les données d’un site resté plusieurs jours sans visite ; l’icône évite ce problème.
- **Pas de navigation privée pour créer le plateau.** À la fermeture de la fenêtre privée, le navigateur oublie tout : les droits de l’organisateur et, sans Firebase, le plateau lui-même.
- **Toute personne qui a le lien peut saisir des scores.** Envoyez-le aux éducateurs, pas dans un groupe public.
- **Une suppression est définitive** : ni l’organisateur, ni un administrateur, ni l’appli ne peuvent récupérer les scores. Au besoin, enregistrez d’abord le PDF. Avec Firebase, elle demande du réseau.
- **Après une suppression**, un téléphone qui avait ouvert le plateau affiche « Ce plateau a été supprimé » dès qu’il l’ouvre avec du réseau ; d’ici là, le plateau reste dans sa liste. Les saisies qu’il n’avait pas encore envoyées sont perdues, et un message le dit. Un téléphone qui n’avait jamais ouvert le plateau affiche « Plateau introuvable », comme pour un lien incomplet : l’appli ne peut pas faire la différence.
- **Un plateau déjà créé garde l’ordre de ses rencontres**, même si une mise à jour de l’appli change l’ordre proposé. Pour prendre le nouveau : « Mise en place », « Ajuster les rencontres », puis « Revenir à l’ordre proposé ».
- **La première ouverture demande du réseau**, de même que créer un plateau ou changer la mise en place avec Firebase. Ensuite, l’appli s’ouvre sans réseau et les scores saisis partent au retour de la connexion. Si l’appli affiche « Réseau revenu, rechargez », ou si le bandeau « Hors ligne » reste affiché alors que le réseau est revenu, rechargez la page : les saisies en attente sont gardées.

## Premier essai réel

À faire avant le premier plateau, avec deux téléphones (A crée le plateau, B ouvre le lien) :

- [ ] B saisit un essai : il apparaît sur A sans recharger.
- [ ] B valide la mi-temps : A la voit « Validée ».
- [ ] A touche « Corriger » et change le score : B voit toujours l’ancien. A touche « Valider la correction » : B voit le nouveau score, la mi-temps est restée « Validée », et B ne peut plus la corriger.
- [ ] A change la mise en place (par exemple, une équipe de plus) : la confirmation annonce les scores perdus ou conservés, et les scores conservés sont toujours là sur les deux téléphones.
- [ ] B passe en mode avion, saisit deux essais : le bandeau « Hors ligne » s’affiche. B quitte le mode avion : les essais arrivent sur A et le bandeau disparaît.
- [ ] B ferme l’appli, passe en mode avion et la rouvre : le plateau s’affiche. B saisit un essai, puis quitte le mode avion **sans recharger la page** : l’essai arrive sur A en quelques secondes. À faire surtout sur iPhone.
- [ ] A crée un second plateau, B l’ouvre, A le supprime : B voit « Ce plateau a été supprimé ».
- [ ] Une fois le mode administrateur activé : B crée un plateau, A le supprime depuis « Administration ». Un mauvais mot de passe est refusé.
- [ ] Sur chaque téléphone, « Résultats » puis « Enregistrer en PDF » : la feuille s’affiche et s’enregistre sous le nom du plateau. Sur iPhone, essayez aussi depuis l’icône de l’écran d’accueil ; si l’impression ne s’y ouvre pas, utilisez « Copier le récapitulatif ».

Si rien n’arrive sur le second téléphone, vérifiez dans l’ordre : la ligne `databaseURL`, la connexion anonyme activée, les règles collées et publiées.

## Pour un développeur

Site statique sans étape de compilation. Node.js 22 ou plus récent, pour les tests seulement.

```sh
python3 -m http.server          # ouvrir http://localhost:8000
npm test                        # logique, règles de sécurité, liste de fichiers et version de sw.js
npm run test:rules              # règles de sécurité seules (évaluateur simplifié, pas le vrai moteur)
npm install --no-save playwright && npx playwright install chromium
npm run test:browser            # parcours complet, faux Firebase, hors ligne (Chromium)
npm run version                 # après toute modification de l’appli
npm run orders                  # recalcule js/orders.js (une heure sur deux processeurs), puis npm run version
```

En développement, le service worker sert les fichiers enregistrés : cochez « Bypass for network » dans les outils du navigateur, ou lancez `npm run version` après chaque changement.

Version du SDK Firebase : `SDK` dans `js/store.js` et `SDK_FILES` dans `sw.js`, à changer ensemble (`npm test` le vérifie).

Ordre des rencontres : les critères sont en tête de `js/ordering.js`. L’ordre de chaque plateau proposé par défaut est cherché à l’avance par `tools/orders.mjs`, qui écrit `js/orders.js` ; dans l’appli, seuls les plateaux ajustés à la main font l’objet d’une recherche, plus courte. Relancez `npm run orders` si les rencontres proposées, leur ordre de départ (`sortByRank`) ou les critères changent ; un nouveau réglage s’ajoute en une ligne dans `DIMENSIONS`. `npm run orders -- "2+2+1 1T"` ne cherche de nouveau que les plateaux nommés et garde les autres lignes ; un meilleur ordre trouvé ailleurs s’ajoute à `tools/seed-orders.mjs`. `tests/ordering.test.js` vérifie toutes les configurations. `js/past-orders.js` retient l’empreinte des ordres proposés par les versions précédentes, pour qu’un plateau déjà enregistré ne passe pas pour réordonné à la main : avant de publier un nouveau `js/orders.js`, lancez `npm run past-orders -- <commit de la version en ligne>`.

Nombre de clubs et de terrains : `MIN_CLUBS`, `MAX_CLUBS` et `TERRAINS` dans `js/state.js`. `database.rules.json` les fixe aussi, avec les identifiants d’équipes et la liste des 45 positions de rencontres (5 clubs à 2 équipes, exception cochée) : à changer ensemble.

Police : Archivo, variable en graisse et en largeur (SIL Open Font License, `assets/fonts/`). QR code : qrcode-generator 1.4.4 (MIT, `js/vendor/`).
