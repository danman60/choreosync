# Connect ChoreoSync to Claude

1. Sign in to ChoreoSync. From Projects, open **Settings**, then look for **API and AI access**.
2. Choose **Make a key**. Name it for the app you want to connect. Leave **May only read** selected for looking up music and downloading finished cuts. Choose **May also change things** to let the app create and rename projects or edit routine lengths and part choices.
3. Choose **Make key**, then **Copy**. Save the key somewhere private before choosing **Done**. You can only see the whole key once.
4. Copy the **MCP address**. In Claude, open **Settings**, then **Connectors**. Choose **Add custom connector** and paste the address.
5. Add a header named `Authorization`. Enter `Bearer`, a space and your key as the value. Keep the key out of chats and screenshots.
6. Try asking Claude, “Which songs in my project have a finished cut, and how long is each one?”

You still upload music, find parts and make cuts in ChoreoSync. A download address lasts one hour. Ask again for a fresh address when you need it.

For your own software, copy the **API address** instead. Add `/openapi.json` to see the available operations. Send the same header with each request.

To disconnect an app, choose **Take back** beside its key and confirm. If you lose a key, take it back and make a new one. If Settings is missing, access has not been enabled for your account.
