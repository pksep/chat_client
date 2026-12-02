(async () => {
  const report = result =>
    window.__TAURI_INTERNALS__.invoke('finish', { result });
  const progress = step =>
    window.__TAURI_INTERNALS__.invoke('progress', { step });
  const wait = async (check, label) => {
    const until = Date.now() + 15000;
    while (!check()) {
      if (Date.now() >= until) throw new Error(label);
      await new Promise(resolve => setTimeout(resolve, 25));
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
    popup.document.body.textContent =
      'Проверка соединения основного WebView при открытом окне звонка';
    await progress('Отдельное окно создано');

    sender = new RTCPeerConnection({ iceServers: [] });
    receiver = new RTCPeerConnection({ iceServers: [] });
    receiver.ontrack = event => {
      const element = document.createElement('audio');
      element.muted = true;
      element.autoplay = true;
      element.srcObject = event.streams[0] || new MediaStream([event.track]);
      document.body.append(element);
      void element.play();
    };
    const candidateErrors = [];
    const pendingSender = [];
    const pendingReceiver = [];
    sender.onicecandidate = event => {
      if (event.candidate && !receiver.remoteDescription)
        pendingReceiver.push(event.candidate);
      else if (event.candidate)
        receiver
          .addIceCandidate(event.candidate)
          .catch(error => candidateErrors.push(String(error)));
    };
    receiver.onicecandidate = event => {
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
      'Не открылся WebRTC data channel'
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
    await report({
      passed: true,
      popup: !popup.closed,
      sender: sender.connectionState,
      receiver: receiver.connectionState,
      dataReceived: receivedMessage,
      audioPackets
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
