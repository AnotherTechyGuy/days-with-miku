<p align="center">
  <img src="docs/images/cover.webp" width="100%" alt="Days with Miku · Miku turns to look at you from by the window in the early morning">
</p>

<p align="center"><b>An open-source AI desktop companion—live and work alongside Hatsune Miku</b></p>

<p align="center">
  <a href="#quick-start">Quick Start</a>　·　<a href="docs/usage.md">User Manual</a>　·　<a href="#acknowledgments">Acknowledgments</a>
</p>

**Days with Miku** is a Windows desktop application featuring Hatsune Miku. Miku lives in a 3D room that shifts with the time of day. You can chat with her, listen to music, stay focused together, or discuss projects—letting her handle research and programming tasks.

The room design and "focus mode" are inspired by [*Chill with You: Lo-Fi Story*](https://www.nestopi.co.jp/chillwithyou/).

![In-game footage of the room: Miku waves hello during the day, checks messages in the evening, and listens to music with headphones at night.](docs/images/moments.webp)

## About Miku

Miku has her own personality and long-term memory. She remembers your preferences, explores the web for things that interest her during her free time, and occasionally shares her new discoveries with you. You each have a diary that you can read and leave notes in for one another.

The room is rendered in real-time using Three.js. When a message arrives, Miku picks up her phone. During breaks, she might listen to music with headphones, play on a handheld console, or take a nap. The small TV on the desk can be used to play music or mini-games, and it displays a countdown when the Pomodoro timer is active.

## Your Personal Agent

As your personal AI agent, Miku can keep track of multiple projects simultaneously. You can discuss plans and organize tasks within a single conversation, or even annotate specific areas that need changes when reviewing your work.  Miku acts as the **primary Agent**, responsible for task planning and verifying results. Multiple **sub-Agents** can operate in parallel in the background, handling tasks such as research, document processing, programming, and testing.

The project is built upon [Pi](https://github.com/earendil-works/pi) and supports scheduled tasks, Skills, and the Model Context Protocol (MCP). Its architectural design draws inspiration from [OpenAI Dots](https://openai.com/index/introducing-dots/) and the [DeepSeek SuperAgent](https://github.com/deepseek-ai/dsh-superagent-prototype).

## Quick Start

### Windows Installation

1. [Download the Windows installer (64-bit)](https://github.com/freezinlove/days-with-miku/releases/download/v0.1.0/Days-with-Miku-Setup-0.1.0-x64.exe).
2. Double-click the downloaded file and follow the on-screen prompts to install.
3. Launch "Days with Miku," navigate to **Settings → Models**, and [add a model service](#configuring-models) to begin chatting with Miku.

If Windows blocks the installation, please do not disable your security protections. Alternatively, you can [run the application from source](#running-from-source).

### Running from Source

After installing [Node.js 24 (or higher)](https://nodejs.org/) and [Git](https://git-scm.com/) on Windows, execute the following commands in PowerShell to launch the application:

```powershell
git clone https://github.com/freezinlove/days-with-miku.git
cd days-with-miku
npm ci
npm run desktop
```

Room assets are included with the repository; there is no need to install Blender. Using the Skill-based scanning and patching features requires Python 3.11 or higher.

### Configuring Models

Navigate to **Settings → Models → Add Provider** to connect your own model service. The application supports both OpenAI-compatible and Anthropic-compatible interfaces. You may use the same model for both chat and background tasks, or configure them separately.  Chat logs, memories, and journals are stored locally on your device. Data required for conversations, tasks, and memory recall is sent to the model service of your choice, which may incur costs. Both primary conversations and background tasks can execute commands with the permissions of your local user account, and any file modifications will take effect immediately. Please only connect to models and extensions that you trust.

For more options, see [Model Configuration](docs/usage.md#configuring-models), [Terminal Commands](docs/usage.md#terminal-and-commands), and [Room Preview](docs/usage.md#room-preview).

## Acknowledgments

- **Hatsune Miku** — [Crypton Future Media, INC.](https://piapro.jp/license/character_guideline) | **Miku V4 Model** — [ISAO](https://booth.pm/ja/items/5381802)
- **Original Artwork (Avatars, Expressions, and App Icon)** — [miratsu](https://x.com/miratsu169)
- **Desktop Plushie ("Fufu")** — [revsworks · Hatsune Miku Plushie](https://sketchfab.com/3d-models/hatsune-miku-plushie-22e25b5fbd444102a175c088e14eb541)
- **Background Music** — [39ch · STUDY WITH MIKU](https://karent.jp/artist/pp000964)

*Days with Miku* is an unofficial fan project. The original source code is licensed under the [MIT License](LICENSE). For information regarding the licensing of characters, models, music, and other dependencies, please refer to the [Third-Party Notices](THIRD_PARTY_NOTICES.md).

![By the window at night; headphones resting on a closed laptop](docs/images/goodnight.webp)
