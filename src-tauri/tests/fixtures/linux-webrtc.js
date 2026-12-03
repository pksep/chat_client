(async () => {
  const report = result =>
    window.__TAURI_INTERNALS__.invoke('finish', { result });
  const progress = step =>
    window.__TAURI_INTERNALS__.invoke('progress', { step });
  const wait = async (check, label, details) => {
    const until = Date.now() + 15000;
    while (!(await check())) {
      if (Date.now() >= until)
        throw new Error(
          details ? label + ': ' + JSON.stringify(details()) : label
        );
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const receiveAudio = track => {
    const element = document.createElement('audio');
    element.muted = true;
    element.autoplay = true;
    element.srcObject = new MediaStream([track]);
    document.body.append(element);
    void element.play();
  };
  const checkLivekit = async stream => {
    const url = window.LINUX_CALL_QA_SFU;
    if (!url) return {};
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/livekit.js';
      script.onload = resolve;
      script.onerror = () =>
        reject(new Error('Не загружен SDK тестового звонка'));
      document.head.append(script);
    });
    const sdk = window.LivekitClient;
    const room = `native-linux-qa-${crypto.randomUUID()}`;
    const encode = bytes =>
      btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '');
    // Только LiveKit --dev на loopback, с фиктивными участниками и публичным devkey.
    const token = async identity => {
      const now = Math.floor(Date.now() / 1000);
      const utf8 = new TextEncoder();
      const header = encode(
        utf8.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
      );
      const payload = encode(
        utf8.encode(
          JSON.stringify({
            iss: 'devkey',
            sub: identity,
            nbf: now - 30,
            exp: now + 300,
            video: {
              room,
              roomJoin: true,
              canPublish: true,
              canSubscribe: true,
              canPublishData: true
            }
          })
        )
      );
      const key = await crypto.subtle.importKey(
        'raw',
        utf8.encode('secret'),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
      const body = `${header}.${payload}`;
      const signature = new Uint8Array(
        await crypto.subtle.sign('HMAC', key, utf8.encode(body))
      );
      return `${body}.${encode(signature)}`;
    };
    const publisher = new sdk.Room({ adaptiveStream: false, dynacast: false });
    const subscriber = new sdk.Room({ adaptiveStream: false, dynacast: false });
    subscriber.on(sdk.RoomEvent.TrackSubscribed, track => {
      if (track.kind === 'audio') receiveAudio(track.mediaStreamTrack);
    });
    try {
      await progress('Подключение LiveKit SDK к локальному SFU');
      const options = { websocketTimeout: 10000, peerConnectionTimeout: 15000 };
      await subscriber.connect(url, await token('native-qa-receiver'), options);
      await publisher.connect(url, await token('native-qa-sender'), options);
      await publisher.localParticipant.publishTrack(
        stream.getAudioTracks()[0].clone(),
        { source: 'microphone' }
      );
      let packets = 0;
      const until = Date.now() + 15000;
      while (!packets && Date.now() < until) {
        for (const participant of subscriber.remoteParticipants.values()) {
          for (const publication of participant.audioTrackPublications.values()) {
            const stats = await publication.track?.getRTCStatsReport();
            stats?.forEach(stat => {
              if (
                stat.type === 'inbound-rtp' &&
                (stat.kind === 'audio' || stat.mediaType === 'audio')
              )
                packets += stat.packetsReceived || 0;
            });
          }
        }
        if (!packets) await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (
        !packets ||
        publisher.state !== 'connected' ||
        subscriber.state !== 'connected'
      )
        throw new Error('SDK не передал аудио через локальный SFU');
      return { sdkConnected: true, sdkAudioPackets: packets };
    } finally {
      await Promise.all([publisher.disconnect(), subscriber.disconnect()]);
    }
  };
  let sender;
  let receiver;
  let audio;
  let oscillator;
  try {
    await progress(
      JSON.stringify({
        secure: window.isSecureContext,
        peerConnection: typeof RTCPeerConnection,
        addTrack:
          typeof RTCPeerConnection !== 'undefined' &&
          'addTrack' in RTCPeerConnection.prototype,
        addTransceiver:
          typeof RTCPeerConnection !== 'undefined' &&
          'addTransceiver' in RTCPeerConnection.prototype,
        mediaDevices: typeof navigator.mediaDevices,
        getUserMedia: typeof navigator.mediaDevices?.getUserMedia
      })
    );
    if (
      typeof RTCPeerConnection === 'undefined' ||
      !('addTrack' in RTCPeerConnection.prototype) ||
      !('addTransceiver' in RTCPeerConnection.prototype) ||
      typeof navigator.mediaDevices?.getUserMedia !== 'function'
    )
      throw new Error(
        'В основном WebView отсутствуют WebRTC / MediaStream API'
      );
    await progress('WebRTC / MediaStream API доступны');

    const popup = window.open(
      'about:blank#sep-chat-call',
      '_blank',
      'popup,width=800,height=600'
    );
    if (!popup) throw new Error('Не создано отдельное окно звонка');
    await wait(() => !!popup.document.body, 'Не готов документ окна звонка');
    popup.document.body.textContent =
      'Проверка соединения основного WebView при открытом окне звонка';
    await window.__TAURI_INTERNALS__.invoke('show_call');
    await wait(
      () => window.__TAURI_INTERNALS__.invoke('call_visible'),
      'Нативное окно звонка не показано'
    );
    await progress('Отдельное окно создано');

    const config = { iceServers: [], bundlePolicy: 'max-bundle' };
    sender = new RTCPeerConnection(config);
    receiver = new RTCPeerConnection(config);
    receiver.ontrack = event => receiveAudio(event.track);
    const candidateErrors = [];
    const pendingSender = [];
    const pendingReceiver = [];
    let senderCandidates = 0;
    let receiverCandidates = 0;
    sender.onicecandidate = event => {
      if (event.candidate?.candidate) senderCandidates++;
      if (event.candidate && !receiver.remoteDescription)
        pendingReceiver.push(event.candidate);
      else if (event.candidate)
        receiver
          .addIceCandidate(event.candidate)
          .catch(error => candidateErrors.push(String(error)));
    };
    receiver.onicecandidate = event => {
      if (event.candidate?.candidate) receiverCandidates++;
      if (event.candidate && !sender.remoteDescription)
        pendingSender.push(event.candidate);
      else if (event.candidate)
        sender
          .addIceCandidate(event.candidate)
          .catch(error => candidateErrors.push(String(error)));
    };
    let receivedMessage = false;
    receiver.ondatachannel = event => {
      event.channel.onmessage = message => {
        receivedMessage = message.data === 'linux-call-qa';
      };
    };
    const data = sender.createDataChannel('linux-call-qa');
    audio = new AudioContext();
    oscillator = audio.createOscillator();
    const destination = audio.createMediaStreamDestination();
    oscillator.connect(destination);
    oscillator.start();
    await audio.resume();
    await progress('Синтетическое аудио запущено');
    const sdkResult = await checkLivekit(destination.stream);
    if (sdkResult.sdkConnected)
      await progress(JSON.stringify(sdkResult));
    for (const track of destination.stream.getAudioTracks())
      sender.addTrack(track, destination.stream);
    await sender.setLocalDescription(await sender.createOffer());
    await receiver.setRemoteDescription(sender.localDescription);
    for (const candidate of pendingReceiver)
      await receiver.addIceCandidate(candidate);
    await receiver.setLocalDescription(await receiver.createAnswer());
    await sender.setRemoteDescription(receiver.localDescription);
    for (const candidate of pendingSender)
      await sender.addIceCandidate(candidate);
    await wait(
      () => data.readyState === 'open',
      'Не открылся WebRTC data channel',
      () => ({
        sender: sender.iceConnectionState,
        receiver: receiver.iceConnectionState,
        senderGathering: sender.iceGatheringState,
        receiverGathering: receiver.iceGatheringState,
        senderCandidates,
        receiverCandidates,
        candidateErrors
      })
    );
    data.send('linux-call-qa');
    await wait(() => receivedMessage, 'Не получены данные через WebRTC');
    await progress('WebRTC data channel передаёт данные');
    let audioPackets = 0;
    const until = Date.now() + 15000;
    while (!audioPackets && Date.now() < until) {
      const stats = await receiver.getStats();
      stats.forEach(stat => {
        if (
          stat.type === 'inbound-rtp' &&
          (stat.kind === 'audio' || stat.mediaType === 'audio')
        )
          audioPackets += stat.packetsReceived || 0;
      });
      if (!audioPackets) await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!audioPackets) throw new Error('Не получен синтетический аудиопоток');
    if (candidateErrors.length) throw new Error(candidateErrors.join('; '));
    if (popup.closed)
      throw new Error('Окно звонка закрылось во время соединения');
    await report({
      passed: true,
      popup: !popup.closed,
      sender: sender.connectionState,
      receiver: receiver.connectionState,
      dataReceived: receivedMessage,
      audioPackets,
      ...sdkResult
    });
  } catch (error) {
    await report({ passed: false, error: String(error) });
  } finally {
    sender?.close();
    receiver?.close();
    oscillator?.stop();
    if (audio) await audio.close();
  }
})();
