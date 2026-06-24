import LoginForm from "../components/LoginForm";

export default function Login({ onForgot, onRegister }: { onForgot: () => void; onRegister: () => void }) {
  return <LoginForm onForgot={onForgot} onRegister={onRegister} />;
}
