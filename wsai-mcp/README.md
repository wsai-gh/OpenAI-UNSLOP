# WSAI Chrome et WSAI Desktop

Ces deux serveurs MCP locaux permettent à un client comme Codex ou VS Code de travailler avec un profil Chrome et les applications Windows ouvertes. Chacun peut être installé séparément.

| Serveur | Usage | Prérequis |
|---|---|---|
| [wsai-chrome](wsai-chrome/README.md) | Lire les onglets, inspecter une page et remplir un formulaire dans le profil associé | Node.js 22 ou plus récent, Chrome 116 ou plus récent et extension fournie |
| [wsai-desktop](wsai-desktop/README.md) | Lire et actionner des contrôles Windows par leur identifiant | Node.js 22 ou plus récent, Windows et Microsoft WinApp CLI |

## Installer avec Codex sous Windows

Le terminal doit pouvoir lancer Git, npm et Codex. Choisissez un emplacement durable pour le dépôt. Codex conservera les chemins absolus des deux serveurs.

```powershell
git clone https://github.com/wsai-gh/OpenAI-UNSLOP.git
cd OpenAI-UNSLOP
npm --prefix wsai-mcp/wsai-chrome run setup:codex:windows
npm --prefix wsai-mcp/wsai-desktop run setup:codex:windows
codex mcp list
```

Chaque installateur vérifie son paquet et enregistre son serveur. Une entrée existante qui pointe ailleurs est conservée et signalée. Les scripts laissent les autres intégrations du client en place.

Pour Chrome, ouvrez `chrome://extensions` dans le profil voulu. Activez le mode développeur, choisissez de charger une extension non empaquetée et sélectionnez `wsai-mcp/wsai-chrome/extension`. Dans une nouvelle session Codex, lancez le serveur puis ouvrez les options de l’extension. Exécutez localement `npm --prefix wsai-mcp/wsai-chrome run token` et collez le résultat dans « Pairing and port ». Gardez ce jeton sur votre machine. Le service local sur `http://127.0.0.1:17373/health` doit afficher `extensionConnected` à `true`.

## Configurer VS Code

Dans **MCP: Open User Configuration**, fusionnez les entrées suivantes avec les serveurs existants. Adaptez le chemin du dépôt. Ouvrez ensuite la liste des serveurs MCP et démarrez les deux entrées.

```json
{
  "servers": {
    "wsai-chrome": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/dev/OpenAI-UNSLOP/wsai-mcp/wsai-chrome/mcp/index.js"]
    },
    "wsai-desktop": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/dev/OpenAI-UNSLOP/wsai-mcp/wsai-desktop/mcp/index.js"]
    }
  }
}
```

## Vérifier la connexion

Demandez au client d’utiliser `list_tabs` pour retrouver le titre d’une page de test, puis `desktop_list_windows` pour repérer une application déjà ouverte. Ces opérations lisent les informations disponibles sans activer de fenêtre. La première lecture des onglets peut attendre jusqu’à neuf secondes au démarrage.

Les tests unitaires se lancent avec `npm test` dans chaque paquet après installation des dépendances. Pour vérifier les interactions, le guide Chrome décrit le test dans un profil Chromium temporaire. Le guide Desktop décrit le test hors écran avec le SDK .NET 10.

## Permissions

Réservez ces outils à un client de confiance. Chrome peut lire le contenu des sites autorisés, exécuter des actions et envoyer un fichier local. Pour rester en arrière-plan, ouvrez les nouveaux onglets avec `active: false` et évitez les captures et l’activation d’onglets. Certaines opérations de capture nécessitent de rendre l’onglet visible. Desktop peut modifier des contrôles accessibles. L’application ciblée peut réagir en ouvrant une fenêtre.

Consultez les [conditions de traitement local](wsai-chrome/PRIVACY.md) avant d’utiliser la console facultative. N’exposez pas le service local sur le réseau. Les clients distants doivent disposer de leur propre prise en charge des processus locaux.

Le code de ce dossier est distribué sous [licence MIT](LICENSE).
