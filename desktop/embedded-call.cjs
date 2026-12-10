'use strict';

const CHAT_ORIGIN = 'https://chat.google.com';
const MEET_ORIGIN = 'https://meet.google.com';
const FRAME_NAME = 'pip_frame';

function visibleMeetFrame() {
  const frame = document.querySelector('iframe[name="pip_frame"]');
  if (!frame?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const { top, bottom, left, right, width, height } = frame.getBoundingClientRect();
  return width >= 200 && height >= 100 && bottom > 0 && right > 0
    && top < innerHeight && left < innerWidth;
}

function moveCall(activate) {
  if (location.origin !== 'https://meet.google.com' || window.name !== 'pip_frame') return false;
  // Use Google's own handoff so it can transfer the live call to the new window.
  const action = document.querySelector('[jscontroller="GVzwQd"] :is(button,[role="button"])');
  if (!action || action.closest('[disabled],[aria-disabled="true"],[inert]')
      || !action.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  if (activate) action.click();
  return true;
}

function watchEmbeddedCall(contents, canMove) {
  let busy = false;
  let attempted;
  const timer = setInterval(async () => {
    if (busy || contents.isDestroyed() || !canMove()) return;
    const top = contents.mainFrame;
    if (top.origin !== CHAT_ORIGIN) return;
    const frame = top.frames.find(candidate => candidate.name === FRAME_NAME && candidate.origin === MEET_ORIGIN);
    if (!frame) {
      attempted = undefined;
      return;
    }

    busy = true;
    try {
      const visible = await top.executeJavaScript(`(${visibleMeetFrame})()`);
      if (!visible) attempted = undefined;
      if (!visible || attempted === frame.frameTreeNodeId || frame.detached || frame.origin !== MEET_ORIGIN) return;
      const ready = await frame.executeJavaScript(`(${moveCall})(false)`);
      if (!ready || !canMove() || frame.detached || frame.origin !== MEET_ORIGIN) return;
      if (await frame.executeJavaScript(`(${moveCall})(true)`, true)) attempted = frame.frameTreeNodeId;
    } catch {
      // The embedded frame can disappear when the call ends or when switching chats.
    } finally {
      busy = false;
    }
  }, 600);
  timer.unref();
  contents.once('destroyed', () => clearInterval(timer));
}

module.exports = { watchEmbeddedCall };
