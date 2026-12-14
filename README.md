# Study Orbit (学习帮)

Study Orbit is a Windows desktop planner for coursework and study routines. It helps students organize courses and assignments, track personal tasks, and build daily habits.

The current application version is **0.2.2.0**.

## Features

- View coursework and deadlines on a Gantt chart.
- Organize personal to-dos and long-term study tasks.
- Hide selected courses or assignments from the planner.
- Create recurring habits and record daily check-ins.
- Use a configurable desktop widget for weather, suggestions, tasks, and study progress.
- Adjust widget modules, font sizes, and layout to suit your desktop.

## Privacy and scope

Study Orbit is an independent project and is not affiliated with or endorsed by Chaoxing. It is designed as a read-only planner: it does not submit assignments, upload work, or change account details.

Planning data and settings are stored locally. Saving account credentials is optional and uses Electron's `safeStorage` when operating-system encryption is available. If location-based weather is enabled, the selected location is used to request weather data from Open-Meteo.

## Development

The application source is in [`source/`](source/).

```sh
cd source
npm ci
npm run dev
```

Useful checks and build commands:

```sh
npm run test:logic
npm run build
npm run build:native
npm run dist:win
```

Building the Windows desktop integration requires the Windows C++ build tools and Windows SDK. `npm run dist:win` creates a Windows x64 installer. Self-signing requires a code-signing certificate configured on the build machine.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE). Third-party dependencies retain their respective licenses.
