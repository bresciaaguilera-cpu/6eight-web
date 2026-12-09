const enigmaForm = document.querySelector("[data-enigma-email]");
enigmaForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = enigmaForm.querySelector("button");
  const status = enigmaForm.querySelector("[role=status]");
  const email = new FormData(enigmaForm).get("email");
  button.disabled = true;
  status.textContent = "Enviando el enigma…";
  try {
    const response = await fetch(enigmaForm.action, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    if (response.status === 429) {
      status.textContent = "Habéis hecho varias solicitudes. Probad dentro de unos minutos.";
    } else if (response.ok) {
      status.textContent = "Solicitud recibida. Revisad la bandeja de entrada o el correo no deseado.";
      enigmaForm.reset();
    } else {
      status.textContent = "No se pudo enviar. Comprobad el correo y volved a intentarlo.";
    }
  } catch {
    status.textContent = "No hemos podido conectar. Volved a intentarlo.";
  } finally {
    button.disabled = false;
  }
});
