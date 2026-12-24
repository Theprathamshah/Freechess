# High-Level Design (HLD) Document: Freechess

Freechess is a modern, open-source chess platform that enables users to play against engines, view, analyze, and review their games. It runs entirely in the browser, with no user accounts and no backend of its own, and includes an AI-driven chess coaching experience.

---

## 1. System Architecture Overview

Freechess is a client-side web app: **Browser-Based Local Engines (Stockfish WASM)** do the analysis, **IndexedDB** stores saved games, and the browser calls third-party APIs directly.

Below is the high-level architecture diagram detailing the component interactions:

```mermaid
graph TD
    %% Client Tier
    subgraph Client ["Client Tier (Browser)"]
        UI["React/Next.js UI (Material UI v6)"]
        Jotai["Global State (Jotai)"]
        IDB[("Local DB (IndexedDB)")]
        Stockfish["Stockfish WASM (Web Workers)"]
        TTS["TTS & Audio Engine"]
    end

    %% External APIs
    subgraph External ["External Services"]
        LichessAPI["Lichess Cloud Eval API"]
        ChessCom["chess.com API"]
        LichessOrg["lichess.org API"]
        Gemini["Google Gemini API (via AI Studio)"]
    end

    %% Hosting
    subgraph Hosting ["Hosting"]
        CloudFront["AWS CloudFront (CDN)"]
        S3["AWS S3 (Static Frontend Assets)"]
    end

    %% Connections
    UI <--> Jotai
    UI <--> IDB
    UI <--> Stockfish
    UI <--> TTS
    
    %% UI to External APIs
    UI -.-> ChessCom
    UI -.-> LichessOrg
    UI -.-> Gemini
    Stockfish -.-> LichessAPI
    
    %% Front end to CDN
    UI <--> CloudFront
    CloudFront <--> S3
```

---

## 2. Component Breakdown

### 2.1. Client Tier (Frontend)
*   **Next.js (React & TypeScript)**: Structured using the Next.js Pages router. Designed with modular page layouts (`play`, `database`, `insights`, `index/analysis`).
*   **Jotai**: Manages lightweight atomic states (e.g., active chessboard FENs, game evaluation history, chess engine settings, and running game states) to minimize react component re-renders.
*   **Material UI (MUI v6)**: Provides responsive layouts, custom slider components, and complex data grids (`@mui/x-data-grid`) for database listings. Customized with a sleek, premium dark-mode theme featuring gold accents (`#c9a227`).
*   **Chess Logic & Chessboard**: `react-chessboard` renders the SVG-based chessboard and accepts move inputs, while `chess.js` validates game rules (checking for mates, stalemates, draws, and legal moves).

### 2.2. Chess Engine Subsystem (Client-Side)
The application achieves high-performance local calculations directly within the browser:
*   **Web Workers**: Stockfish WASM engines (supports Stockfish 11 and Stockfish 17 Lite) are executed in background threads (`UciEngine.ts` and `worker.ts`). This keeps the UI responsive during deep calculations.
*   **Concurrency Controls**: The number of background worker threads is determined dynamically using the client device's hardware capabilities:
    ```typescript
    // Limit workers based on hardware threads, RAM, and platform
    const maxWorkersNbFromThreads = Math.max(1, Math.round(navigator.hardwareConcurrency - 4));
    const maxWorkersNbFromDevice = isIosDevice() ? 2 : isMobileDevice() ? 4 : 8;
    ```
*   **COOP/COEP Headers**: Stockfish WASM requires `SharedArrayBuffer` for multi-threaded transposition tables. To grant access to this browser API, the host server must issue strict security headers. These are configured in the `next.config.ts` headers and deployed on AWS CloudFront via custom `ResponseHeadersPolicy`:
    *   `Cross-Origin-Embedder-Policy: require-corp`
    *   `Cross-Origin-Opener-Policy: same-origin`
*   **Lichess Cloud Evaluation Fallback**: Before starting local Stockfish processing, the engine queries the Lichess Cloud Eval API. If a position's evaluation is cached at or above the desired search depth, it is resolved instantly, saving CPU cycles.

### 2.3. Storage Subsystem
*   **Saved games (IndexedDB)**: Powered by the `idb` wrapper in `useGameDatabase.ts`. Saves games, PGN records, and move-by-move evaluations in the browser.
*   **Imported Insights games (memory)**: Games fetched on the Insights page are kept in React state only, so they are lost on page reload.
*   **Preferences and puzzle progress (localStorage)**.

### 2.4. Batch Analysis (Insights)
`useChessInsights.ts` analyzes games one at a time with Stockfish 17 Lite in the browser, using the same `UciEngine.evaluateGame` as the Analysis page. Evaluations of saved games are written to IndexedDB. The tab must stay open while a batch runs.

### 2.5. AI Chess Coach (Gemini Integration)
Integrated with `@google/generative-ai` on the client tier:
*   Summarizes the user's game metrics (win rate as white vs. black, openings accuracy, phase-wise strength, blunder count).
*   Sends a structured prompt directly to a Google Gemini model (e.g., `gemini-1.5-flash`, `gemini-1.5-pro`) using the user's private API key (cached in local storage).
*   Generates a highly-personalized, actionable report outlining the user's top 3 weaknesses and how they can improve.

---

## 3. Key Workflow: Importing Games into Insights

1.  The user enters a Lichess or Chess.com username.
2.  The browser fetches up to 50 recent games directly from that site's public API.
3.  Games are merged into the in-memory list by ID, keeping any existing evaluations.
4.  The user clicks **Analyze** to evaluate every game that has no evaluation yet.

---

## 4. Deployment Architecture

*   **AWS S3**: Hosts static-compiled frontend builds (HTML, JS, CSS, client-side images).
*   **AWS CloudFront**: Serves as the CDN. Implements a `ResponseHeadersPolicy` that injects the required COOP and COEP headers, making sure local multithreaded engines can run securely.
