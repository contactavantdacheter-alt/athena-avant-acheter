# Passerelle IA sécurisée ATHENA (préparation uniquement)

Cette passerelle est implémentée dans le dépôt, mais elle n'est pas déployée. L'application ne pourra l'appeler qu'après configuration des secrets et de l'URL.

## Architecture
- L'application ATHENA envoie uniquement le texte de synthèse au Worker.
- Le Worker appelle Mistral Chat Completions.
- La clé Mistral reste dans les secrets Cloudflare, jamais dans GitHub ni dans l'application.
- Un jeton ATHENA distinct protège l'accès au Worker.
- CORS limite les appels au site GitHub Pages ATHENA.
- Les corps de requête sont limités à 100 Ko et les prompts à 50 000 caractères.
- La sortie du modèle est plafonnée à 2 500 tokens par appel.
- Les prompts et les réponses ne sont pas écrits dans les journaux par ce code.

## Limites de cette première version
- Aucun plafond mensuel de dépenses n'est encore appliqué côté serveur. Le plafond de sortie par appel ne suffit pas à garantir un budget de 5 €/mois. Ne pas déployer ni configurer une API payante avant d'ajouter un compteur mensuel fiable.
- Texte uniquement : les photos et PDF ne sont pas transmis à l'IA.
- Les photos sont seulement comptées/référencées dans le prompt.
- Les valeurs DPE doivent être saisies dans la fiche diagnostic.
- Aucun stockage cloud de l'analyse n'est réalisé par le Worker.

## Configuration à effectuer uniquement après accord
1. Créer un compte Cloudflare Workers (offre Free possible).
2. Déployer ce dossier comme Worker.
3. Définir les secrets `MISTRAL_API_KEY` et `ATHENA_ACCESS_TOKEN`.
4. Conserver la variable `ALLOWED_ORIGIN` limitée à l'origine officielle du site.
5. Configurer l'URL du Worker et le jeton ATHENA dans l'application.
6. Tester une demande courte et vérifier les limites et coûts côté Mistral.

**Important :** le mode gratuit Mistral API ne garantit pas des appels gratuits. La documentation Mistral indique que les requêtes API du mode gratuit peuvent renvoyer une erreur 402 tant que l'accès API n'est pas inclus dans une offre éligible ou que des crédits prépayés / paiements à l'usage ne sont pas activés. Ne pas activer de paiement sans validation explicite.



## Mise à jour de l'application — 7 décembre 2026

L'interface de la branche de développement ne demande désormais plus d'adresse de Worker ni de jeton statique dans le navigateur. Les champs et appels qui stockaient le jeton dans `localStorage` ont été retirés. Le flux d'analyse manuelle reste disponible : préparer les consignes à partir du dossier, les copier dans ChatGPT, joindre les photos/PDF manuellement, coller le résultat dans ATHENA et l'enregistrer dans le dossier. La conclusion client reste distincte.

Le service worker utilise désormais le cache `athena-app-v5-cache` afin que la nouvelle interface remplace le cache précédent après mise à jour.

Cette modification rend le parcours manuel plus sûr et utilisable sans API payante, mais ne constitue pas encore une connexion IA automatique. Le Worker existant contient encore l'ancien mécanisme de jeton et reste **non déployable** jusqu'à son remplacement complet par l'authentification Access et le contrôle de budget D1.

## Décision de sécurité — 7 décembre 2026

**Ne pas déployer le Worker dans son état actuel.** Le jeton statique `ATHENA_ACCESS_TOKEN` demandé par cette version serait stocké dans le navigateur ; il est donc extractible et réutilisable. CORS ne constitue pas une authentification.

Architecture retenue pour la prochaine version :
- Protéger le Worker avec **Cloudflare Access**, autoriser uniquement l'adresse e-mail du propriétaire et vérifier l'identité validée côté Worker via `ctx.access`.
- Héberger à terme l'interface ATHENA et l'API sous le même Worker/origine afin d'éviter une dépendance aux cookies tiers Safari entre GitHub Pages et `workers.dev`. GitHub Pages reste l'environnement actuel tant que la migration n'a pas été testée.
- Utiliser une base **Cloudflare D1** pour un registre mensuel persistant des réservations et consommations IA. Si D1 est indisponible, si le coût ne peut pas être estimé ou si le plafond est atteint, l'appel IA doit être refusé (comportement fermé).
- Réserver le coût maximal estimé avant chaque appel, puis régulariser selon l'usage réel retourné par le fournisseur. Les réservations expirées doivent être traitées sans jamais libérer deux fois un même montant.
- Ne pas considérer les limites gratuites de Cloudflare comme un plafond de dépense IA.

Cloudflare documente la protection des Workers, y compris les URL `workers.dev`, par Access. D1 a des quotas gratuits, mais les requêtes sont bloquées si les limites quotidiennes gratuites sont dépassées. Cela doit conduire à un refus temporaire de l'analyse, jamais à une bascule payante automatique.

La version actuelle avec `ATHENA_ACCESS_TOKEN` dans le navigateur est conservée uniquement comme prototype non déployable et doit être remplacée avant toute activation.
