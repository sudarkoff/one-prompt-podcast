// The transcript's time buttons play the episode from that moment.
const audio = document.querySelector("audio");
document.querySelector(".transcript")?.addEventListener("click", ({ target }) => {
  const button = target.closest("button[data-time]");
  if (!button) return;
  audio.currentTime = Number(button.dataset.time);
  audio.play();
});
