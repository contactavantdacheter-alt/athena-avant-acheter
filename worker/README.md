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
