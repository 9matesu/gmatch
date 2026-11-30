import { svg, box, pill, line, path, text, txtlines, rect, C, W, H } from './kit.mjs'

const L = [
  ['Host node', C.node], ['Client', C.client], ['Mesh / P2P', C.mesh],
  ['Worker (blind)', C.worker], ['Durable store', C.store], ['Warning', C.warn],
]
const pages = []
const add = (s) => pages.push({ svg: s })

// ── 1. Topology ───────────────────────────────────────────────────────────────
add(svg('Topologia alvo: um nó, clientes, malha direta', 'Visão geral · 1', `
${rect(40, 120, W - 80, 800, '#fbfcfe', C.line, 16)}
${pill(600, 120, 300, 44, 'Cloudflare Worker · rendezvous cego', C.workerL, C.worker, 17)}
${text(750, 186, 'sealed mail + diretório + /api/swarm/ws (relay cego)', 15, C.muted)}

${pill(675, 470, 240, 100, 'gMatch Official\\nHOST NODE', C.nodeL, C.node, 22)}
${text(795, 600, 'SQLite · WS · object store', 15, C.muted)}

${pill(150, 300, 170, 70, 'Client A', C.clientL, C.client, 19)}
${pill(1270, 300, 170, 70, 'Client B (USA)', C.clientL, C.client, 19)}
${pill(150, 700, 170, 70, 'Client C', C.clientL, C.client, 19)}
${pill(1270, 700, 170, 70, 'Client D', C.clientL, C.client, 19)}

${line(320, 335, 675, 490, C.client, 'arrowB')}
${line(1270, 335, 915, 490, C.client, 'arrowB')}
${line(320, 735, 675, 560, C.client, 'arrowB')}
${line(1270, 735, 915, 560, C.client, 'arrowB')}

${line(320, 335, 1270, 335, C.mesh, 'arrowG', '9 7')}
${line(150, 370, 150, 700, C.mesh, 'arrowG', '9 7')}
${line(320, 735, 1270, 735, C.mesh, 'arrowG', '9 7')}
${line(1440, 370, 1440, 700, C.mesh, 'arrowG', '9 7')}
${path('M320 335 L1440 735', C.mesh, '', '9 7', 1.5)}
${path('M1270 335 L320 735', C.mesh, '', '9 7', 1.5)}

${text(795, 870, 'Azul = cliente → nó (estado autoritativo, DB + WS)    Verde = cliente ↔ cliente (mail selado, mídia swarm, ops assinadas)', 16, C.ink)}
`, L))

// ── 2. Runtime / process boundaries ──────────────────────────────────────────
add(svg('Processos e limites de confiança', 'Runtime · 2', `
${box({ x: 40, y: 130, w: 440, h: 300, title: 'Electron main (CommonJS .cjs)', fill: C.nodeL, stroke: C.node, body: ['Gerencia janela, bandeja, updater', 'Gerencia o sidecar Bun (supervisionado)', 'Lê/escreve shared/blocklist.json', 'Vault AES-256-GCM em <userData>'] })}
${box({ x: 520, y: 130, w: 420, h: 300, title: 'Preload (contextBridge)', fill: C.clientL, stroke: C.client, body: ['window.gmatch.* → IPC', 'vaultGet / vaultPin / clearCache', 'serverState / serverSet / probe', 'Sem Node.js no renderer'] })}
${box({ x: 980, y: 130, w: 560, h: 300, title: 'Renderer (Vite + React 19 + Tailwind 4)', fill: C.clientL, stroke: C.client, body: ['useLobby, useP2P, useCourierDms, feed', 'IndexedDB orbit-gallery + vault local', 'localStorage gmatch.save.v1 (pts)', 'NUNCA chama booru direto: IPC → main'] })}
${line(480, 280, 520, 280, C.line, 'arrow')}
${line(940, 280, 980, 280, C.line, 'arrow')}

${box({ x: 40, y: 500, w: 620, h: 300, title: 'Bun sidecar :8790 (host mode)', fill: C.storeL, stroke: C.store, body: ['Hono API · SQLite orbit.sqlite · blobs', '/api/lobby, /api/posts, /api/objects', 'WS ticketado ws-bus (broadcastToUser/Room)', 'Identidade Ed25519; toda request assinada'] })}
${box({ x: 700, y: 500, w: 420, h: 300, title: 'Cloudflare Worker (rendezvous)', fill: C.workerL, stroke: C.worker, body: ['DO SQLite: mail selado + diretório', '/api/swarm/ws: relay SWARM_FRAME', 'Não lê, não autentica, não guarda mundo'] })}
${box({ x: 1160, y: 500, w: 380, h: 300, title: 'Outros nós (pares)', fill: C.greyL, stroke: C.line, body: ['Cada install tem seu próprio mundo', 'Malha WebRTC DataChannel', 'Nó pode atuar como relay/rendezvous'] })}
${line(360, 430, 360, 500, C.node, 'arrowR')}
${line(660, 650, 700, 650, C.worker, 'arrow')}
${line(910, 650, 1160, 650, C.mesh, 'arrowG', '8 6')}
${line(1260, 430, 1360, 500, C.client, 'arrowB', '8 6')}
${text(795, 880, 'Regra de ouro: o renderer fala com UM nó (o seu, em host; o do host, em client). Toda chamada é assinada com a chave Ed25519 local.', 16, C.ink)}
`, L))

// ── 3. Data ownership ─────────────────────────────────────────────────────────
add(svg('Quem guarda o quê', 'Propriedade de dados · 3', `
${box({ x: 40, y: 130, w: 300, h: 380, title: 'Nó (SQLite)', fill: C.storeL, stroke: C.store, body: ['Users, LobbyPlayers, GameMatches', 'MatchInvites, Objects, Likes, Followers', 'Notifications, Economy, Objects blob', 'Autoritativo para duelos, hacks, moderação'] })}
${box({ x: 360, y: 130, w: 300, h: 380, title: 'Renderer (local)', fill: C.clientL, stroke: C.client, body: ['gmatch.save.v1 → pts, tags, caps, shards', 'IndexedDB orbit-gallery (bytes)', 'Vault / imgcache criptografado (.enc)', 'Operation log (post.create, reaction.add)'] })}
${box({ x: 680, y: 130, w: 300, h: 380, title: 'Worker (cego)', fill: C.workerL, stroke: C.worker, body: ['Mail selado TTL ~120s', 'Diretório TTL 24h', 'Sockets de relay em memória', 'NENHUM dado de mundo'] })}
${box({ x: 1000, y: 130, w: 300, h: 380, title: 'Pares (swarm)', fill: C.meshL, stroke: C.mesh, body: ['Bytes endereçados por sha256', 'SWARM_HAVE / WANT / CHUNK', 'swarm-v1: DEK selada por transferência', 'Cada downloader vira seeder'] })}
${box({ x: 1320, y: 130, w: 220, h: 380, title: 'NUNCA cruza', fill: C.warnL, stroke: C.warn, body: ['pts do idle → g$ (ponte única: shards → g$)', 'Chave privada Ed25519', 'Conteúdo do mail selado'] })}

${box({ x: 40, y: 550, w: 1480, h: 300, title: 'Consequência prática — por que "ver" e "poder interagir" divergem', fill: '#fff8e6', stroke: C.warn, body: [
  'O roster da arena é MULTI-NÓ (presença via Worker). O queue/invite/match é MONO-NÓ (tabelas do nó).',
  'Um par visível no roster pode não ter linha Users/LobbyPlayers neste nó — aparece Online, mas não é pareável nem convidável.',
  'Posts de um par são linhas origin:peer resolvidas por HASH; se os bytes não existem localmente nem no nó, o tile esconde reversivelmente.',
  'Correção adotada: o endereço público do host entra no beacon assinado → todos os clientes dialam o MESMO nó → uma única DB/WS.' ] })}
`, L))

// ── 4. Client join / connection ───────────────────────────────────────────────
add(svg('Como um cliente conecta ao nó central', 'Conexão · 4', `
${box({ x: 40, y: 130, w: 340, h: 120, title: '1 · Descobrir', fill: C.clientL, stroke: C.client, body: ['Diretório / código gmatch://node/...'] })}
${box({ x: 420, y: 130, w: 340, h: 120, title: '2 · Validar URL', fill: C.clientL, stroke: C.client, body: ['http(s), porta, DNS/IPv4/IPv6 literal'] })}
${box({ x: 800, y: 130, w: 340, h: 120, title: '3 · Health probe', fill: C.storeL, stroke: C.store, body: ['GET /api/health (8s) → status ok'] })}
${box({ x: 1180, y: 130, w: 360, h: 120, title: '4 · Dashboard', fill: C.storeL, stroke: C.store, body: ['200/401/403 prova que rota existe'] })}
${line(380, 190, 420, 190, C.line, 'arrow')}
${line(760, 190, 800, 190, C.line, 'arrow')}
${line(1140, 190, 1180, 190, C.line, 'arrow')}

${box({ x: 40, y: 300, w: 340, h: 120, title: '5 · Senha (se exigida)', fill: C.warnL, stroke: C.warn, body: ['Verificada NO host (scrypt, lockout)'] })}
${box({ x: 420, y: 300, w: 340, h: 120, title: '6 · Gravar ponteiro', fill: C.clientL, stroke: C.client, body: ['server-mode.json v:2 + gmatch.api.url'] })}
${box({ x: 800, y: 300, w: 340, h: 120, title: '7 · Relaunch', fill: C.clientL, stroke: C.client, body: ['Renderer base = URL do host; SEM sidecar local'] })}
${box({ x: 1180, y: 300, w: 360, h: 120, title: '8 · Auto-registro', fill: C.storeL, stroke: C.store, body: ['Toda request assinada cria Users.last_seen'] })}
${line(380, 360, 420, 360, C.line, 'arrow')}
${line(760, 360, 800, 360, C.line, 'arrow')}
${line(1140, 360, 1180, 360, C.line, 'arrow')}
${path('M1360 250 L1360 300', C.line, 'arrow')}

${box({ x: 40, y: 480, w: 1480, h: 340, title: 'Validação de WS: o ponto cego corrigido', fill: '#fff8e6', stroke: C.warn, body: [
  'O join prova apenas HTTP /api/health. Um túnel que derruba upgrades de WebSocket parecia saudável.',
  'Swarm, mail e duelos dependem de WS: sem isso, o cliente caía para polling de 20s ou para "sem rota".',
  'O host deve publicar um endereço com proxy reverso que ENCAMINHE WSS (Cloudflare Tunnel, Caddy, ngrok).',
  'Esse endereço vai em "Advanced address override" → gmatch.server.register.endpoint_hint → beacon assinado.',
  'O cliente usa a MESMA URL para REST e WS (wsUrlForBase: http→ws, https→wss).' ] })}
`, L))

// ── 5. Presence & discovery ───────────────────────────────────────────────────
add(svg('Presença e descoberta multi-nó', 'Roster · 5', `
${box({ x: 40, y: 140, w: 420, h: 200, title: 'Emissor (a cada 60s)', fill: C.clientL, stroke: C.client, body: ['PresenceBeacon assinado (Ed25519)', 'Inclui nodeUrl = endereço público dialável', 'Inclui pfpHash opcional (avatar por conteúdo)', 'Publicado no nó + Worker'] })}
${box({ x: 580, y: 140, w: 420, h: 200, title: 'Caixa de correio pública', fill: C.workerL, stroke: C.worker, body: ['token = sha256("orbit-global-presence-v1")', 'Dois nós leem a MESMA caixa', 'Beacons TTL 120s; futuro >30s descartado', 'Firma verificada; orbitId = sha256(pubkey)'] })}
${box({ x: 1120, y: 140, w: 420, h: 200, title: 'Receptor', fill: C.clientL, stroke: C.client, body: ['Lê caixa do nó + do Worker', 'rememberPeerNode(id, nodeUrl) assinado', 'Roster: merge por id, campo vazio never apaga', 'Sighting = online + last_seen agora'] })}
${line(460, 240, 580, 240, C.worker, 'arrow')}
${line(1000, 240, 1120, 240, C.worker, 'arrow')}

${box({ x: 40, y: 400, w: 700, h: 240, title: 'Três fontes, UM roster (utils/peerRoster.ts)', fill: C.greyL, stroke: C.line, body: [
  'GET /api/users/online (nó local, 60s)',
  'PRESENCE / PROFILE frames via SWARM_FRAME relay',
  'Tracker mesh (HELLO assinado) + diretório do Worker',
  'Regra: valor novo vence; vazio não apaga o que já se sabe.' ] })}
${box({ x: 780, y: 400, w: 760, h: 240, title: 'Arena merge (useLobby.mergeRosterPresence)', fill: C.nodeL, stroke: C.node, body: [
  'Linha do nó: status real (waiting / in_match / idle)',
  'Linha da presença: cards vazias, status online',
  'O badge "Other node" marca peers sem linha no nó',
  'Convite é bloqueado localmente com o motivo real — não com 404 enganoso.' ] })}
`, L))

// ── 6. Transport ladder ───────────────────────────────────────────────────────
add(svg('Escolha de transporte: direct-first, relay como garantia', 'Transporte · 6', `
${box({ x: 40, y: 140, w: 340, h: 260, title: '1 · Direct (melhor)', fill: C.meshL, stroke: C.mesh, body: ['Global IPv6 (2000::/3) host candidate', 'Radmin 26/8 (VPN)', 'STUN Google + Cloudflare → srflx/prflx', 'mDNS .local para LAN privada', 'Só promove a "direct" quando DataChannel ABRE'] })}
${box({ x: 420, y: 140, w: 340, h: 260, title: '2 · Relay do nó', fill: C.storeL, stroke: C.store, body: ['SWARM_FRAME via WS ticketado do host', 'broadcastToUser funciona no nó central', 'Chunks swarm-v1 SELADOS (DEK por transfer)', 'Nó vê metadados: quem quer qual id'] })}
${box({ x: 800, y: 140, w: 340, h: 260, title: '3 · Relay do Worker', fill: C.workerL, stroke: C.worker, body: ['/api/swarm/ws, cego, global', 'Sem autenticação: TODO mundo recebe', 'Sockets reconstruídos no wake do DO', '16 KiB/frame, 256 sockets, fan-out'] })}
${box({ x: 1180, y: 140, w: 360, h: 260, title: '4 · TURN explícito', fill: C.warnL, stroke: C.warn, body: ['Configurado em Settings/env apenas', 'iceTransportPolicy: relay', 'Nenhum TURN anônimo é empacotado', 'openrelay.metered.ca = 401/blackhole'] })}
${path('M380 270 L420 270', C.line, 'arrow')}
${path('M760 270 L800 270', C.line, 'arrow')}
${path('M1140 270 L1180 270', C.line, 'arrow')}

${box({ x: 40, y: 460, w: 1480, h: 320, title: 'Limite físico honesto', fill: '#fff8e6', stroke: C.warn, body: [
  'Dois pares IPv4 em NAT simétrico, sem IPv6 público, sem port forward e sem TURN: NENHUM DataChannel direto é possível.',
  'Nesse caso a única garantia é um relay dialável: o nó central com endereço público (túnel + WSS) ou o Worker.',
  'O relay NÃO é Direct: latência maior e metadados visíveis. A UI rotula a rota real — nunca inventa "direct".',
  'Conectar ao nó central resolve isso para TODOS os clientes: o relay é o próprio nó, sempre online.' ] })}
`, L))

// ── 7. Media ladder ───────────────────────────────────────────────────────────
add(svg('Escada de mídia: de bytes locais para a rede', 'Mídia · 7', `
${box({ x: 40, y: 140, w: 290, h: 300, title: '1 · Vault / IndexedDB', fill: C.storeL, stroke: C.store, body: ['gmcache:// (LRU 300MB criptografado)', 'vault://f/<hash> (permanente)', 'Blob URL local verificado por sha256', 'Ordem: local SEMPRE vence hotlink'] })}
${box({ x: 360, y: 140, w: 290, h: 300, title: '2 · Conteúdo por hash', fill: C.meshL, stroke: C.mesh, body: ['contentAddressedMedia.ts', 'Local por id OU por hash (verificado)', 'SWARM_WANT(expectedHash) → seeder', 'Bytes errados são recusados'] })}
${box({ x: 680, y: 140, w: 290, h: 300, title: '3 · Nó (quem tem bytes)', fill: C.storeL, stroke: C.store, body: ['GET /api/objects/:id assinado', '≤1MB no outbox; ≤8MB register', '>8MB: só metadata → descriptor p2p', 'Multipart do servidor NÃO aceita posts'] })}
${box({ x: 1000, y: 140, w: 290, h: 300, title: '4 · Swarm por id', fill: C.meshL, stroke: C.mesh, body: ['requestSwarmObject(id, 5s)', 'SWARM_HAVE anuncia ids retidos', 'Re-pergunta só o que já se quer', '1 ask → terminalMiss → retry por evento'] })}
${box({ x: 1320, y: 140, w: 220, h: 300, title: '5 · Honesto', fill: C.warnL, stroke: C.warn, body: ['"No preview" / tile oculto', 'Reversível em PEER_ONLINE / MEDIA_RETRY', 'Nunca hotlink quebrado', 'Nunca spinner infinito'] })}
${line(330, 290, 360, 290, C.line, 'arrow')}
${line(650, 290, 680, 290, C.line, 'arrow')}
${line(970, 290, 1000, 290, C.line, 'arrow')}
${line(1290, 290, 1320, 290, C.line, 'arrow')}

${box({ x: 40, y: 490, w: 1480, h: 290, title: 'Correção aplicada nesta sessão', fill: '#e7f5ec', stroke: C.mesh, body: [
  'ANTES: feedProjection descartava uma linha com content_hash se a url não era UUID — o tile nunca montava, então nenhum evento podia trazê-lo de volta.',
  'DEPOIS: linha com hash 40–64 hex sobrevive ao gate síncrono; ObjectImage decide o hide reversível.',
  'Isso explica "posts do Sleeves apareciam e sumiam": a decisão agora pertence ao tile, não à projeção.',
  'Limite restante: se o autor está offline e o nó nunca recebeu os bytes (>8MB), a imagem é genuinamente indisponível até um seeder voltar.' ] })}
`, L))

// ── 8. Publication ────────────────────────────────────────────────────────────
add(svg('Publicar um post: bytes + metadados + op assinada', 'Publicação · 8', `
${box({ x: 40, y: 140, w: 340, h: 200, title: '1 · forgeMediaLocally', fill: C.clientL, stroke: C.client, body: ['sha256(bytes) = objectId = endereço', 'Seed local (IndexedDB/vault) + RAM', 'magnet/urn.descriptor sem sobrescrever bytes'] })}
${box({ x: 420, y: 140, w: 340, h: 200, title: '2 · Register no nó', fill: C.storeL, stroke: C.store, body: ['POST /api/objects/register', '≤1MB no outbox; ≤8MB extra register', 'Recipients para privado/duelo', 'Objects.content_url = urn:sha256:...'] })}
${box({ x: 800, y: 140, w: 340, h: 200, title: '3 · Outbox durável', fill: C.clientL, stroke: C.client, body: ['gmatch_post_outbox_v1 ANTES da rede', 'local → pending → replicated', 'rearmMissingReplicated em boot', 'Nunca perde o post por timeout'] })}
${box({ x: 1180, y: 140, w: 360, h: 200, title: '4 · post.create assinado', fill: C.meshL, stroke: C.mesh, body: ['manifesto vincula contentCid', 'append ao durable operation log', 'broadcast imediato (peer online)', 'Boot re-publica pendentes (level-triggered)'] })}
${line(380, 240, 420, 240, C.line, 'arrow')}
${line(760, 240, 800, 240, C.line, 'arrow')}
${line(1140, 240, 1180, 240, C.line, 'arrow')}

${box({ x: 40, y: 400, w: 700, h: 280, title: '5 · Leitura pelo outro cliente (mesmo nó)', fill: C.storeL, stroke: C.store, body: [
  'GET /api/posts devolve a linha com content_hash',
  'Se o nó tem bytes (≤8MB): /api/objects/:id serve direto',
  'Se não tem: contentAddressedMedia tenta swarm por hash',
  'Ambos os lados confiam no sha256, nunca no caption' ] })}
${box({ x: 780, y: 400, w: 760, h: 280, title: '6 · Leitura por cliente em OUTRO nó', fill: C.workerL, stroke: C.worker, body: [
  'post.create cruzou via SWARM_OP no relay do Worker',
  'A linha vira origin:peer com contentCid',
  'Likes: reaction.add precisa do post.create NO LOG LOCAL — se não chegou, falha honesta',
  'Solução do usuário: TODOS apontam para o nó central → uma DB, sem divergência' ] })}
`, L))

// ── 9. Feed projection & reversible hide ──────────────────────────────────────
add(svg('Feed: projeção, hide reversível, contagens', 'Feed · 9', `
${box({ x: 40, y: 140, w: 280, h: 250, title: 'Fontes', fill: C.greyL, stroke: C.line, body: ['serverPosts (nó)', 'peerFeedPosts (op log)', 'optimistic + pinned + outbox', 'aplique tombstones e dedupe por id'] })}
${box({ x: 350, y: 140, w: 300, h: 250, title: 'Gate síncrono', fill: C.storeL, stroke: C.store, body: ['Só roda depois de itemsHydrated', 'Node-servable ou hash → sobrevive', 'Texto sempre é conteúdo', 'Linha sem bytes Some depois'] })}
${box({ x: 680, y: 140, w: 300, h: 250, title: 'ObjectImage', fill: C.meshL, stroke: C.mesh, body: ['resolve bytes pela escada', 'onLoad → promove de volta', 'onMediaUnavailable → markMediaDead', '8s cap; re-arm em PEER_ONLINE'] })}
${box({ x: 1010, y: 140, w: 260, h: 250, title: 'deadPosts', fill: C.warnL, stroke: C.warn, body: ['Set local por montagem', 'Esconde o tile, não apaga a row', 'Limpa ao remontar feed', 'Retry de mídia repovoa'] })}
${box({ x: 1300, y: 140, w: 240, h: 250, title: 'Render', fill: C.clientL, stroke: C.client, body: ['Mídia → autor → caption → ações', 'Text-only: card limpo', 'Sem "No preview" permanente'] })}
${line(320, 265, 350, 265, C.line, 'arrow')}
${line(650, 265, 680, 265, C.line, 'arrow')}
${line(980, 265, 1010, 265, C.line, 'arrow')}
${line(1270, 265, 1300, 265, C.line, 'arrow')}

${box({ x: 40, y: 450, w: 1480, h: 320, title: 'Ordem de decisão (quem manda em quê)', fill: '#fff8e6', stroke: C.warn, body: [
  '1. Tomestone / exclusões → apagam a row (decisão do autor / do jogador).',
  '2. Gate de projeção → só descarta o que NÃO tem caminho de resolução (nem nó, nem hash, nem local).',
  '3. ObjectImage → decide se os bytes chegaram; timeout é TERMINAL mas re-armável.',
  '4. Utilizador vê o resultado: like/follow vivem no tile — esconder o tile esconde o botão. Corrigir a projeção foi o que devolveu o like do Sleeves.' ] })}
`, L))

// ── 10. Arena / duel state machine ────────────────────────────────────────────
add(svg('Arena: da fila ao resultado', 'Duelos · 10', `
${constStates()}
${box({ x: 40, y: 430, w: 700, h: 300, title: 'O que é node-local (por design)', fill: C.storeL, stroke: C.store, body: [
  'LobbyPlayers / GameMatches / MatchInvites no SQLite do nó',
  'Deck gate: conta Objects no nó',
  'broadcastToUser: só sockets DESTE nó',
  'Conclusão: cliente no nó central → tudo funciona; nós distintos → ilhas separadas' ] })}
${box({ x: 780, y: 430, w: 760, h: 300, title: 'Cartas do duelo', fill: C.meshL, stroke: C.mesh, body: [
  'uploadMatchCard: forge local + register com Recipients',
  'Opponent busca /api/objects/:id no nó central',
  'useObjectImage deriva hash de urn:/magnet automaticamente',
  '>8MB sem bytes no nó depende de seeder vivo — limite honesto' ] })}
`, L))

function constStates() {
  const states = [
    ['join', 60, C.clientL, C.client],
    ['autoqueue', 350, C.clientL, C.client],
    ['lobby', 640, C.storeL, C.store],
    ['pick', 930, C.storeL, C.store],
    ['reveal', 1220, C.storeL, C.store],
  ]
  let s = states.map(([t, x, f, st]) => pill(x, 150, 250, 60, t, f, st, 18)).join('')
  for (let i = 0; i < states.length - 1; i++) s += line(states[i][1] + 250, 180, states[i + 1][1], 180, C.line, 'arrow')
  const states2 = [['decide', 930, C.storeL, C.store], ['round_result', 640, C.warnL, C.warn], ['result', 350, C.nodeL, C.node]]
  s += path('M1345 210 L1345 300 L1055 300', C.line, 'arrow')
  s += states2.map(([t, x, f, st]) => pill(x, 270, 250, 60, t, f, st, 18)).join('')
  s += line(930, 300, 890, 300, C.line, 'arrow')
  s += line(640, 300, 600, 300, C.line, 'arrow')
  s += text(795, 380, '5 rounds · prazo por fase no relógio do nó · push via WS', 16, C.muted)
  return s
}

// ── 11. DMs + domination ──────────────────────────────────────────────────────
add(svg('Mensagens e dominação: o mesmo envelope selado', 'DM / Dominação · 11', `
${box({ x: 40, y: 140, w: 360, h: 250, title: 'Enviar (facade única)', fill: C.clientL, stroke: C.client, body: ['sel1to1(body, kind, signer, recipient)', 'COPIA 1: SWARM_DM → malha/relay', 'COPIA 2: PUT /api/mail/:token', 'DOMINAÇÃO usa a MESMA facade'] })}
${box({ x: 440, y: 140, w: 360, h: 250, title: 'Malha (verde)', fill: C.meshL, stroke: C.mesh, body: ['DataChannel direto OU SWARM_FRAME', 'Funciona sem mailbox alcançável', 'Fire-and-forget; dedupe por id', 'Recebido via setSwarmDmHandler'] })}
${box({ x: 840, y: 140, w: 360, h: 250, title: 'Caixa (azul/roxo)', fill: C.workerL, stroke: C.worker, body: ['TTL ~120s; polling 20s se sem WS', 'Múltiplas bases: nó + Worker', 'open1to1 verifica assinatura', 'Dominação agora usa base do par'] })}
${box({ x: 1240, y: 140, w: 300, h: 250, title: 'Escala de entrega', fill: C.storeL, stroke: C.store, body: ['sending → delivered (dm_ack)', 'Seen só com dm_read watermark', 'Edit/delete/react autor-only', 'Nunca inventa "delivered"'] })}
${line(400, 265, 440, 265, C.mesh, 'arrowG')}
${line(800, 265, 840, 265, C.line, 'arrow')}
${line(1200, 265, 1240, 265, C.line, 'arrow')}

${box({ x: 40, y: 450, w: 1480, h: 320, title: 'Correção aplicada nesta sessão', fill: '#e7f5ec', stroke: C.mesh, body: [
  'ANTES: DominationMeshManager chamava client.send direto — sem cópia SWARM_DM e sem a base do nó do destinatário.',
  'DEPOIS: chama facade.send (a mesma dos DMs). Um par consentido atrás de NAT, sem mailbox, agora recebe o efeito pela malha.',
  'Limites honestos: mail do Worker tem teto de 64 KiB; wallpaper/game_bg inline grandes precisam vir objeto content-addressed.',
  'Spy-feed e dominação server-side continuam no nó (broadcastToUser) — cross-node real exigiria estado compartilhado.' ] })}
`, L))

// ── 12. Notifications ─────────────────────────────────────────────────────────
add(svg('Notificações: três faixas, uma lista', 'Notificações · 12', `
${box({ x: 40, y: 150, w: 440, h: 260, title: '1 · Linha do servidor', fill: C.storeL, stroke: C.store, body: ['Notifications table (SQLite do nó)', 'likes, comments, follows, match, system', 'Push WS; prune 48h; máx 50', 'Sobrevive ao cliente offline'] })}
${box({ x: 520, y: 150, w: 440, h: 260, title: '2 · Derivada local (courier)', fill: C.workerL, stroke: C.worker, body: ['DMs e salas: derivada da message store', 'Mesmo seen stamp do badge do chat', 'Ler = abrir conversa + dm_read', 'Nome sem display real é suprimido'] })}
${box({ x: 1000, y: 150, w: 540, h: 260, title: '3 · Linha de pares (op log)', fill: C.meshL, stroke: C.mesh, body: ['report.create, follow.add, reaction.add, comment.create', 'Derivada de ops ACEITAS no log durável', 'Autor é quem pode agir (sem admin na malha)', 'Read state durable por op id'] })}
${line(480, 280, 520, 280, C.line, 'arrow')}
${line(960, 280, 1000, 280, C.line, 'arrow')}

${box({ x: 40, y: 470, w: 1480, h: 280, title: 'Regras que evitam drift', fill: '#fff8e6', stroke: C.warn, body: [
  'mergeNotifications keyed por notificationKey; badge e breakdown vêm dos itens merged — nunca de um contador paralelo.',
  'Nunca notificar a si mesmo; eventos repetidos em 5 min são dedupados; edits não renotificam.',
  '"Mark all read" limpa servidor + pares, mas NÃO apaga courier: DM é mensagem real, só some ao abrir a thread.',
  'Alvo canônico: #/feed?post=<id>&comment=<id>; fallback post → feed; nunca "nenhum lugar".' ] })}
`, L))

// ── 13. Worlds & identity ─────────────────────────────────────────────────────
add(svg('Worlds: o que é global e o que é por servidor', 'Isolamento · 13', `
${box({ x: 40, y: 150, w: 700, h: 300, title: 'GLOBAL (você é a mesma pessoa em todo mundo)', fill: C.clientL, stroke: C.client, body: ['Keypair Ed25519/X25519 (DPAPI)', 'Save idle: pts, tags, caps, shards, galeria', 'Vault e imgcache criptografados em disco', 'Badges, collections, preferências de view'] })}
${box({ x: 780, y: 150, w: 760, h: 300, title: 'POR MUNDO (namespace por nó)', fill: C.storeL, stroke: C.store, body: ['Feed snapshot, operation log (IndexedDB)', 'SWARM_HAVE / roster / chat seen / tombstones', 'worldId = w_<fnv1a do endereço>', 'Host mode = UM mundo, no root legado'] })}
${line(740, 300, 780, 300, C.line, 'arrow')}

${box({ x: 40, y: 500, w: 1480, h: 280, title: 'Troca de mundo', fill: '#fff8e6', stroke: C.warn, body: [
  'Overlay mostra o novo nó sendo polled: /api/health com AbortController 4s, só aceita db_ready.',
  'Timeout volta à lista com o motivo real; falha em CLIENT faz rollback de TODOS os ponteiros.',
  'Nada é fabricado: um mundo que não responde é offline, não "vazio".',
  'Bytes de mídia são por conteúdo (sha256) — nunca rebaixados por trocar de mundo.' ] })}
`, L))

// ── 14. Reflection ────────────────────────────────────────────────────────────
add(svg('Reflexão arquitetural: faz sentido? é simples? é resistente?', 'Avaliação · 14', `
${box({ x: 40, y: 140, w: 720, h: 210, title: 'FAZ SENTIDO — sim, com uma condição', fill: '#e7f5ec', stroke: C.mesh, body: ['A topologia do desenho é exatamente o modelo: nó central autoritativo + malha P2P.', 'Condição: TODOS os clientes apontam para o mesmo nó público. Aí DB/WS são compartilhados.', 'Sem isso, cada nó é uma ilha — e jogos/notificações/like não cruzam.'] })}
${box({ x: 800, y: 140, w: 740, h: 210, title: 'SIMPLES — parcial', fill: C.warnL, stroke: C.warn, body: ['Simples no centro: uma API, um DB, um WS, um contrato de frame.', 'Não simples na borda: 3 transportes, escada de mídia de 5 degraus, 12 fontes de feed.', 'Complexidade é inerente a P2P + mídia + moderação; não é acidental.'] })}
${box({ x: 40, y: 390, w: 720, h: 210, title: 'RESISTENTE — sim, se configurado', fill: '#e7f5ec', stroke: C.mesh, body: ['Sidecar supervisionado; DO relay reconstrói sockets no wake.', 'Cache-first, retry reversível, backoff com jitter, health probe antes de dialar.', 'Falha honesta: "sem rota" / "No preview" — nunca sucesso fabricado.'] })}
${box({ x: 800, y: 390, w: 740, h: 210, title: 'EXTENSA — sim, e é o ponto forte', fill: C.storeL, stroke: C.store, body: ['Cobre: clicker, feed, posts, DMs, duelos, dominação, watch, badges, admin, updater.', 'Cada feature tem um único dono e um contrato compartilhado (protocol/).', 'Extensão futura: mover estado de duelo para SWARM_OPpara nós diferentes.'] })}
${box({ x: 40, y: 640, w: 1480, h: 200, title: 'Veredito', fill: C.nodeL, stroke: C.node, body: [
  'A arquitetura é coerente e resiliente DENTRO do modelo de nó central. O que parecia "muitos bugs" era uma única confusão: roster multi-nó + estado mono-nó.' ,
  'O caminho de maior alavancagem não foi reescrever: foi fazer o endereço público do host chegar ao beacon assinado e manter posts content-addressed montados.',
  'Risco restante: sem túnel/WSS ou IPv6 público, "conexão garantida" é fisicamente impossível — a UI diz a verdade em vez de fingir.' ] })}
`, L))

export { pages }
