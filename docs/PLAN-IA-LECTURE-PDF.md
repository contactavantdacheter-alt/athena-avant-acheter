# ATHENA — plan d'intégration IA et lecture des diagnostics

Date de vérification : 7 décembre 2026  
Branche de travail : `athena/fiabilisation-socle`

## Décision immédiate

Préparer une intégration **à la demande**, sans clé API dans le navigateur, sans téléversement automatique et sans activation de service payant. Le prototype actuel reste utilisable hors ligne. Tant que le proxy et une clé API ne sont pas configurés, l'application conserve son fonctionnement actuel de préparation manuelle du prompt.

Aucun secret, jeton, mot de passe ou clé API ne doit être ajouté au dépôt GitHub, à `index.html`, au stockage IndexedDB ou au service worker.

## Architecture cible

1. **PWA iPhone** : collecte et conservation locales des dossiers, photos, réponses et diagnostics. L'utilisateur choisit explicitement « Lancer l'analyse IA ».
2. **Préparation locale** : assembler uniquement les éléments sélectionnés et afficher un récapitulatif des données qui vont quitter l'appareil.
3. **Proxy serveur** : petit Cloudflare Worker gratuit, avec clé fournisseur conservée dans un secret serveur. Le Worker vérifie la méthode, l'origine autorisée, la taille et le format des requêtes, applique des limites d'utilisation et relaie uniquement vers le fournisseur configuré.
4. **Fournisseur IA** : Mistral API en premier choix à évaluer, sous réserve de l'accord de l'utilisateur sur les conditions, la région de traitement et la facturation.
5. **Retour contrôlé** : résultat affiché en brouillon. Rien n'est ajouté aux conclusions ou rapports tant que l'utilisateur ne valide pas et n'enregistre pas.

Le Worker gratuit Cloudflare annonce 100 000 requêtes par jour et 10 ms de temps CPU par requête. Le temps d'attente réseau est distinct du temps CPU. Cela semble suffisant pour un proxy minimal, mais ne constitue pas une garantie de disponibilité ni un engagement de coût nul si une configuration payante est activée. Configurer un plafond de dépense à zéro / rester sur Free et ne pas activer Workers Paid.

## Coûts et abonnement Mistral

- L'offre Mistral Free donne accès à Vibe/Le Chat, mais les appels API effectués avec une clé en mode Free peuvent échouer en HTTP 402 tant que l'organisation n'a pas de crédits prépayés ou d'offre incluant l'usage API.
- Les abonnements Mistral Pro, Education et Team peuvent inclure des enveloppes d'utilisation API distinctes de Vibe. Il faut vérifier l'offre réelle du compte avant de conclure qu'une API est incluse.
- À la date de vérification, Mistral Small 4 est affiché à 0,15 USD / million de tokens en entrée et 0,60 USD / million en sortie. Le traitement régional peut ajouter un supplément (la page de prix indique +10 % pour l'inférence régionale). Les prix peuvent changer.
- Le coût de l'API est distinct du prix de l'abonnement ChatGPT et d'un éventuel abonnement Mistral Chat.
- Ne pas acheter de crédits, activer le pay-as-you-go ou saisir un moyen de paiement sans autorisation explicite.
- Ajouter ultérieurement un compteur local d'appels et une limite mensuelle configurable de 5 € ; bloquer les appels si le plafond est atteint ou si le coût ne peut pas être estimé.

## Lecture des diagnostics PDF

### Étape 1 — extraction locale, sans IA ni téléversement

Intégrer PDF.js dans les ressources locales de la PWA (pas dépendre uniquement d'un CDN) afin d'extraire le texte des PDF qui contiennent une couche texte. L'extraction se fait sur l'iPhone et les fichiers restent dans IndexedDB. Présenter le texte extrait, le nombre de pages et les éventuelles pages sans texte ; demander confirmation avant d'enregistrer les champs DPE.

PDF.js ne réalise pas l'OCR des pages scannées. Les images et PDF scannés doivent être clairement signalés comme non lisibles par cette première étape.

### Étape 2 — OCR des scans, option séparée

Évaluer ensuite un OCR local (par exemple Tesseract.js) pour les pages scannées, après mesure des performances et de la mémoire sur iPhone. Si l'OCR distant Mistral est retenu, il devra être une action distincte, avec aperçu des pages envoyées et confirmation explicite. La page tarifaire Mistral affiche OCR 4.1 à 4 USD / 1 000 pages ; cette dépense ne doit jamais être engagée automatiquement.

### Étape 3 — validation humaine

L'extraction propose des valeurs (classe énergie, classe climat, consommation, émissions, coût annuel, dates, anomalies et recommandations). L'utilisateur compare chaque valeur à la page source et confirme avant intégration dans la fiche diagnostic. ATHENA ne doit jamais présenter l'extraction comme un diagnostic réglementaire.

## État du code au 7 décembre 2026

Le Worker et l'interface de configuration existent dans la branche de développement. Le Worker limite le corps JSON à 100 Ko, le prompt à 50 000 caractères et la sortie à 2 500 tokens par appel. Il n'est pas déployé. Aucun compte Cloudflare, secret, clé API ou paiement n'a été activé. Il n'existe pas encore de plafond mensuel garanti côté serveur : la connexion réelle doit rester désactivée jusqu'à la mise en place de ce contrôle.

## Confidentialité et sécurité

- Aucun envoi de photos, de PDF ou de notes par défaut.
- Sélection dossier par dossier et action de confirmation à chaque analyse distante.
- Avertissement clair avant envoi de données personnelles ou d'adresse.
- Ne jamais inclure les données d'un autre dossier dans une requête.
- Ne jamais journaliser le contenu des dossiers côté Worker ; journaliser seulement des métriques techniques minimales.
- Clé API uniquement dans les secrets du Worker.
- Authentification du proxy à concevoir avant mise en production : un Worker public sans authentification pourrait être détourné et générer des coûts.
- Limiter les tailles, les tokens, la fréquence et les modèles autorisés côté serveur.
- Les résultats IA sont des suggestions à relire ; aucune modification silencieuse des données originales.

## Ordre de réalisation

- [x] Conserver la préparation manuelle actuelle du prompt.
- [x] Garder le développement isolé sur une branche, sans déploiement.
- [x] Vérifier les limites et tarifs officiels des options envisagées.
- [ ] Ajouter l'extraction locale PDF.js et le retour des pages sans texte.
- [ ] Ajouter l'écran de prévisualisation et de validation des données extraites.
- [x] Développer le Worker minimal, sans clé ni service activé dans cette étape.
- [x] Retirer de l'interface le jeton statique stocké dans le navigateur et désactiver l'appel distant non sécurisé.
- [x] Conserver un parcours immédiat d'analyse manuelle : copier le prompt du dossier, joindre les sources dans ChatGPT, coller et enregistrer le résultat dans ATHENA.
- [ ] Réimplémenter l'analyse distante uniquement après authentification Cloudflare Access et plafond D1.
- [ ] Ajouter un contrôle mensuel de dépenses côté serveur, fiable et persistant (prérequis avant toute activation API payante).
- [ ] Tester le Worker en environnement isolé, puis sur iPhone : réseau absent, reprise réseau, erreurs API, limites et sauvegarde.
- [ ] Demander l'accord explicite avant tout compte fournisseur, clé API, crédit ou déploiement.

## Sources officielles consultées

- Cloudflare Workers — limites : https://developers.cloudflare.com/workers/platform/limits/
- Mistral — tarification API : https://docs.mistral.ai/inference/pricing
- Mistral — limites et accès API : https://docs.mistral.ai/fr/admin/billing-usage/usage-limits
- Mistral — abonnements et usage inclus : https://docs.mistral.ai/admin/billing-usage/subscriptions
- Mistral — OCR : https://mistral.ai/fr/pricing/api/
- Supabase — tarifs : https://supabase.com/pricing

Ce document est un plan technique ; il ne signifie pas qu'un compte, un service, une clé ou une facturation a été activé.


## Complément de conception sécurité et budget — 7 décembre 2026

### Authentification
La version actuelle du Worker n'est pas déployable : le jeton Bearer demandé par l'interface est conservé dans `localStorage`, donc accessible à tout script exécuté sur l'origine et récupérable depuis l'appareil. La vérification CORS ne protège pas contre un appel direct hors navigateur.

La cible est Cloudflare Access avec une politique autorisant une seule adresse e-mail. Le Worker doit refuser toute requête sans identité Access validée et vérifier l'adresse exacte côté serveur via `ctx.access.getIdentity()`. La documentation Cloudflare confirme que l'accès peut protéger un Worker et son URL `workers.dev`. 

### Compatibilité iPhone / Safari
Pour éviter de dépendre d'un cookie Access envoyé en contexte tiers entre le site GitHub Pages et le domaine `workers.dev`, la cible de production est de servir l'application ATHENA et les routes API depuis le même Worker et la même origine. Cette migration n'est pas faite ; elle devra préserver les données locales et être testée avant de remplacer GitHub Pages.

### Registre de dépenses
D1 est une option gratuite pour un prototype à faible volume (quotas documentés : 5 millions de lignes lues/jour, 100 000 écrites/jour et 5 Go de stockage au niveau Free, avec blocage des requêtes au dépassement quotidien). Le registre devra utiliser des écritures conditionnelles atomiques / transactions pour empêcher deux appels simultanés de dépasser le plafond.

Règles impératives :
1. Plafond configuré en centimes d'euro : 500 au maximum par mois civil.
2. Estimer prudemment le coût avant l'appel ; réserver ce montant atomiquement.
3. Si prix du modèle, taux de change, usage maximal ou estimation sont inconnus : refuser l'appel.
4. Si le fournisseur retourne une erreur ou si le résultat d'usage est absent : conserver la réservation jusqu'à réconciliation sûre ; ne pas supposer que l'appel n'a rien coûté.
5. Après réponse, calculer le coût réel depuis les tokens entrée/sortie et les tarifs vérifiés, ajouter une marge de change, puis régulariser la réservation.
6. Si la base est indisponible ou les quotas D1 dépassés : refuser l'analyse ; ne jamais basculer sur une base mémoire, locale ou payante.
7. Afficher le cumul du mois et le solde avant chaque demande ; bloquer automatiquement à 5 €.
8. Aucun achat de crédits, paiement à l'usage, Workers Paid ou autre montée en gamme sans accord explicite.

### Sources Cloudflare consultées
- Protection Access des Workers et des URL workers.dev : https://developers.cloudflare.com/workers/configuration/cloudflare-access/
- URL workers.dev et gestion de l'accès : https://developers.cloudflare.com/workers/configuration/routing/workers-dev/
- Quotas et limites Workers : https://developers.cloudflare.com/workers/platform/limits/
- Tarification et quotas D1 : https://developers.cloudflare.com/d1/platform/pricing/
- Dépassement des quotas gratuits D1 : https://developers.cloudflare.com/d1/reference/faq/

**Aucune ressource Cloudflare n'a été créée ou déployée pendant cette étape.**


## Parcours utilisable immédiatement

Sur la branche de développement, l'onglet Analyse ATHENA conserve un parcours sans coût API : ATHENA prépare les consignes à partir du dossier choisi ; l'utilisateur les copie dans ChatGPT, ajoute séparément les photos et diagnostics sources, puis colle le résultat dans ATHENA. Le résultat est enregistré dans la relecture du dossier, sans écraser les réponses ou conclusions originales. La formulation client reste dans son champ distinct et nécessite validation. L'analyse automatique via Worker est retirée de l'interface jusqu'à la mise en place de l'authentification et du compteur.


## Implémentation sécurité côté Worker — 7 décembre 2026

La passerelle a été remplacée sur la branche de développement par une version qui :
- exige une identité Cloudflare Access via `ctx.access.getIdentity()` et une adresse e-mail autorisée côté serveur ;
- n'accepte plus le jeton Bearer statique ;
- exige le binding D1 et les tarifs + conversion monétaire avant tout appel ;
- réserve le coût estimé dans un compteur mensuel de 500 centimes avant l'appel IA ;
- utilise une mise à jour SQL conditionnelle atomique pour réserver le budget ;
- conserve toute réservation si l'usage ou la régularisation sont incertains ;
- limite le corps à 100 Ko, le prompt à 50 000 caractères et la sortie à 2 500 tokens.

Le schéma SQL est fourni dans `worker/migrations/0001_ai_budget.sql`. La configuration Wrangler ne contient volontairement aucun identifiant D1 ni secret ; ils ne seront ajoutés qu'après création réelle de la base et validation de la configuration.

La tarification publique Mistral consultée affiche pour `mistral-small-latest` 0,15 USD / million de tokens en entrée et 0,60 USD / million en sortie. Le Worker ne fige pas ces tarifs : il exige des variables explicites revérifiées à l'activation. Source : https://docs.mistral.ai/inference/pricing

### Vérifications effectuées
- Syntaxe JavaScript du Worker vérifiée par analyseur JavaScript : OK.
- Syntaxe du script intégré dans `index.html` vérifiée : OK.
- Identifiants HTML dupliqués : aucun.
- Contrôles d'interface de l'analyse manuelle présents.
- Aucun test d'exécution sur Cloudflare, aucun test D1 distant, aucune analyse réelle Mistral : non exécutés.
- Aucune ressource Cloudflare créée, aucun déploiement, aucun secret API, aucun paiement.

### Prochaine étape bloquante
Créer la base D1 gratuite, appliquer la migration, configurer Access sur le Worker et tester les scénarios de refus avant toute activation de Mistral. La migration de l'application vers la même origine que le Worker reste nécessaire pour une connexion fiable dans Safari.
