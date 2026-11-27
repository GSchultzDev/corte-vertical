# Contribuindo com o OpenVerticalClip

Obrigado por ajudar a manter uma ferramenta de edição aberta, rápida e auditável!

## Diretrizes Principais
1. **Zero Rede / Zero Telemetria:** Pull requests que introduzam chamadas externas, rastreadores ou dependências desnecessárias serão recusados.
2. **Paridade Preview ↔ FFmpeg:** Qualquer mudança em `src/layoutMath.ts` DEVE ser espelhada em `src-tauri/src/ffmpeg.rs` e validada com:
   - `npm run test:math`
   - `cargo test` (dentro de `src-tauri`)
3. **Simplicidade:** Prefira APIs nativas da Web/Rust a novas bibliotecas. Mantenha o código curto e fácil de auditar.
