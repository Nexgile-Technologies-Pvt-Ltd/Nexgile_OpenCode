for (const item of document.querySelectorAll('.has-more')) {
  item.addEventListener('mouseenter', () => item.classList.add('open'))
  item.addEventListener('mouseleave', () => item.classList.remove('open'))
}

const contrast = document.getElementById('contrast')
contrast?.addEventListener('click', () => {
  const isStrong = document.documentElement.classList.toggle('strong-colours')
  contrast.setAttribute('aria-pressed', String(isStrong))
})
