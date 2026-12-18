import './vitrine.css'

/** 404 sem login: não leva a nenhuma tela que exige acesso. */
export default function NaoEncontrada() {
  document.title = 'Página não encontrada'
  return <div className="vt vt-404">
    <h1>Página não encontrada</h1>
    <p>O endereço não existe ou mudou.</p>
    <a className="vt-botao" href="/vitrine">Ver a vitrine</a>
  </div>
}
